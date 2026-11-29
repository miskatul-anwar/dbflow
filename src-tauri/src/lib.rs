//! DB2E — Tauri application entry point.
//!
//! All analysis (CSV and spreadsheet parsing, functional-dependency mining, normalization,
//! foreign-key detection, ERD/SQL/report generation) runs in the Rust engine
//! (`crates/db2e-core`), linked natively here. The webview only renders the UI.
//!
//! A run is driven by four commands:
//!   `engine_upload`   one file's bytes (binary IPC body, or base64 text on Android; name in the `x-file-name`
//!                     header, run in `x-run-id`);
//!   `engine_prepare`  parse and analyse the uploads on a background thread, streaming progress;
//!   `engine_finish`   apply relation names from the on-device model and build every output;
//!   `engine_cancel`   stop a running `engine_prepare`.
//! `engine_call` exposes any single engine function (JSON in, JSON out).
//!
//! Files opened from the operating system ("Open with DB2E", a file association, or a file dropped on the app's icon)
//! reach the UI through `take_opened_paths` and `read_opened_file`. Only paths the OS handed over can be read: the app
//! gets no general permission to read the disk.

mod shell;

use db2e_core::analysis::Progress;
use db2e_core::pipeline::InputFile;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request, Response};
use tauri::State;
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
struct Engine {
    /// Uploaded files by id, with the run they belong to (so a cancelled run's files are dropped).
    uploads: Mutex<HashMap<u64, (String, InputFile)>>,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    next_upload: AtomicU64,
}

fn decode_name(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 3 <= bytes.len() {
            if let Ok(b) = u8::from_str_radix(&raw[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Decodes standard base64 (with or without padding); `None` if the text is not base64.
fn decode_base64(text: &str) -> Option<Vec<u8>> {
    fn value(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some(u32::from(c - b'A')),
            b'a'..=b'z' => Some(u32::from(c - b'a') + 26),
            b'0'..=b'9' => Some(u32::from(c - b'0') + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let text = text.trim_end_matches('=').as_bytes();
    if text.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() / 4 * 3 + 2);
    for chunk in text.chunks(4) {
        let mut n = 0u32;
        for (k, &c) in chunk.iter().enumerate() {
            n |= value(c)? << (18 - 6 * k);
        }
        let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&bytes[..chunk.len() - 1]);
    }
    Some(out)
}

/// The uploaded file's bytes. The desktop webviews send them as a binary body. Android's WebView cannot pass a
/// request body to the app, so Tauri sends the call as JSON there: the app sends base64 text (a byte array is
/// accepted too).
fn upload_bytes(body: &InvokeBody) -> Result<Vec<u8>, String> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(Value::String(text)) => {
            decode_base64(text).ok_or_else(|| "the file bytes are not valid base64".to_string())
        }
        InvokeBody::Json(Value::Array(items)) => items
            .iter()
            .map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()))
            .collect::<Option<Vec<u8>>>()
            .ok_or_else(|| "the file bytes are not a byte array".to_string()),
        _ => Err("expected the file bytes as the request body".into()),
    }
}

/// Async so the copy of a large file never runs on the main thread (Tauri runs plain commands there, and the
/// window cannot repaint or take input while one is busy).
#[tauri::command]
async fn engine_upload(request: Request<'_>, engine: State<'_, Engine>) -> Result<u64, String> {
    let bytes = upload_bytes(request.body())?;
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(decode_name)
        .unwrap_or_else(|| "data.csv".into());
    let run = request
        .headers()
        .get("x-run-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let id = engine.next_upload.fetch_add(1, Ordering::Relaxed) + 1;
    engine
        .uploads
        .lock()
        .map_err(|e| e.to_string())?
        .insert(id, (run, InputFile { name, bytes }));
    Ok(id)
}

#[tauri::command]
async fn engine_prepare(
    run_id: String,
    uploads: Vec<u64>,
    operations: Vec<String>,
    options: Value,
    on_progress: Channel<Progress>,
    engine: State<'_, Engine>,
) -> Result<Value, String> {
    let files: Vec<InputFile> = {
        let mut store = engine.uploads.lock().map_err(|e| e.to_string())?;
        uploads
            .iter()
            .filter_map(|id| store.remove(id).map(|(_, f)| f))
            .collect()
    };
    let flag = Arc::new(AtomicBool::new(false));
    engine
        .cancels
        .lock()
        .map_err(|e| e.to_string())?
        .insert(run_id.clone(), flag.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        let progress = |p: Progress| {
            let _ = on_progress.send(p);
        };
        let cancelled = || flag.load(Ordering::Relaxed);
        let (session, naming) = db2e_core::session::prepare(files, operations, options, &progress, &cancelled);
        json!({ "session": session, "naming": naming })
    })
    .await
    .map_err(|e| e.to_string());
    engine.cancels.lock().map_err(|e| e.to_string())?.remove(&run_id);
    result
}

#[tauri::command]
async fn engine_finish(
    session: u64,
    answers: Option<HashMap<String, String>>,
    namer_error: Option<String>,
    on_progress: Channel<Progress>,
) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let progress = |p: Progress| {
            let _ = on_progress.send(p);
        };
        // The result is already JSON text; hand it to the webview without re-encoding.
        db2e_core::session::finish(session, answers, namer_error, &progress)
            .map(|json| Response::new(InvokeResponseBody::Json(json)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn engine_cancel(run_id: String, engine: State<'_, Engine>) {
    if let Ok(c) = engine.cancels.lock() {
        if let Some(flag) = c.get(&run_id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
    // Files uploaded for a run that was cancelled before it started would otherwise stay in memory.
    if let Ok(mut store) = engine.uploads.lock() {
        store.retain(|_, (run, _)| *run != run_id);
    }
}

#[tauri::command]
async fn engine_call(method: String, args: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || db2e_core::call(&method, args))
        .await
        .map_err(|e| e.to_string())?
}

/// Extensions the app opens from the OS: data files (as in the Files sidebar) and saved workflows (`.json`).
const OPENABLE: &[&str] = &[
    "csv", "xml", "json", "xlsx", "xlsm", "xlsb", "xltx", "xltm", "xlam", "xls", "xlt", "xla", "xlw", "ods", "ots",
    "fods",
];

/// Largest file opened from the OS: the same ceiling as an upload (100 MB).
const MAX_OPEN_BYTES: u64 = 100 * 1024 * 1024;

fn openable(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| OPENABLE.contains(&e.to_ascii_lowercase().as_str()))
}

/// The files among command-line arguments: flags, missing paths and unsupported types are skipped; relative paths are
/// resolved against `cwd` (the second launch's working directory, not this process's).
fn paths_from_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(a);
            if p.is_absolute() {
                p
            } else {
                cwd.join(p)
            }
        })
        .filter(|p| p.is_file() && openable(p))
        .collect()
}

/// Paths the operating system handed to the app. `pending` holds those the UI has not taken yet; `allowed` those it may
/// still read (each once).
#[derive(Default)]
struct OpenedPaths {
    pending: Mutex<Vec<String>>,
    allowed: Mutex<HashSet<PathBuf>>,
}

impl OpenedPaths {
    /// Queue paths for the UI; returns how many were queued.
    fn offer(&self, paths: Vec<PathBuf>) -> usize {
        let (Ok(mut pending), Ok(mut allowed)) = (self.pending.lock(), self.allowed.lock()) else {
            return 0;
        };
        let n = paths.len();
        for p in paths {
            pending.push(p.to_string_lossy().into_owned());
            allowed.insert(p);
        }
        n
    }

    fn take(&self) -> Vec<String> {
        self.pending
            .lock()
            .map(|mut p| std::mem::take(&mut *p))
            .unwrap_or_default()
    }

    /// The path, if the OS handed it over and it has not been read yet (it can be read once).
    fn claim(&self, path: &str) -> Result<PathBuf, String> {
        let p = PathBuf::from(path);
        let mut allowed = self.allowed.lock().map_err(|e| e.to_string())?;
        if allowed.remove(&p) {
            Ok(p)
        } else {
            Err("only files opened from the system can be read".into())
        }
    }
}

fn read_capped(path: &Path, max: u64) -> Result<Vec<u8>, String> {
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if len > max {
        return Err(format!("the file is larger than {} MB", max / (1024 * 1024)));
    }
    std::fs::read(path).map_err(|e| e.to_string())
}

/// Paths opened from the OS that the UI has not taken yet (each path is handed out once).
#[tauri::command]
fn take_opened_paths(opened: State<'_, OpenedPaths>) -> Vec<String> {
    opened.take()
}

/// The bytes of a file the OS opened with the app. Refuses any other path.
#[tauri::command]
async fn read_opened_file(path: String, opened: State<'_, OpenedPaths>) -> Result<Response, String> {
    let p = opened.claim(&path)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || read_capped(&p, MAX_OPEN_BYTES))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Response::new(InvokeResponseBody::Raw(bytes)))
}

/// Queue files the OS opened and tell the UI to take them; bring the window forward.
#[cfg(desktop)]
fn deliver_opened(app: &AppHandle, paths: Vec<PathBuf>) {
    if app.state::<OpenedPaths>().offer(paths) > 0 {
        let _ = app.emit("opened-paths", ());
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // One core stays free for the window, so tabs, dialogs and other workspaces respond during a large run.
    db2e_core::reserve_cores(1);
    let builder = tauri::Builder::default();
    // A second launch (a file opened from Explorer/Finder while the app runs) hands its files to this window instead
    // of opening another one. It must be the first plugin.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        deliver_opened(app, paths_from_args(argv.into_iter().skip(1), Path::new(&cwd)));
    }));
    let builder = builder
        .manage(Engine::default())
        .manage(OpenedPaths::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    // The window opens where and how it was left (the config's `maximized` applies to the first launch only).
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        // In-app updates (checked from the page; see src/services/updater.ts) and the restart that applies one.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    builder
        .setup(|_app| {
            // The main window, with the material this OS supports (see shell.rs), and the macOS menu bar.
            shell::create_main_window(_app)?;
            #[cfg(target_os = "macos")]
            shell::install_menu(_app)?;
            // Files the app was launched with (Windows and Linux pass them as arguments).
            #[cfg(desktop)]
            {
                let cwd = std::env::current_dir().unwrap_or_default();
                _app.state::<OpenedPaths>()
                    .offer(paths_from_args(std::env::args().skip(1), &cwd));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_upload,
            engine_prepare,
            engine_finish,
            engine_cancel,
            engine_call,
            take_opened_paths,
            read_opened_file
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // macOS hands opened files to the running app as an event, not as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls
                    .into_iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .filter(|p| p.is_file() && openable(p))
                    .collect();
                deliver_opened(_app, paths);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_upload_bodies_from_every_webview() {
        let raw = InvokeBody::Raw(b"a,b\n1,2\n".to_vec());
        assert_eq!(upload_bytes(&raw).unwrap(), b"a,b\n1,2\n");
        // Android: base64 text, with and without padding, and every length remainder.
        for (text, bytes) in [
            ("", &b""[..]),
            ("YQ==", b"a"),
            ("YWI=", b"ab"),
            ("YWJj", b"abc"),
            ("YWJjZA", b"abcd"),
        ] {
            assert_eq!(upload_bytes(&InvokeBody::Json(json!(text))).unwrap(), bytes, "{text}");
        }
        let all: Vec<u8> = (0..=255).collect();
        let encoded = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0+P0BBQkNERUZHSElKS0xNTk9QUVJTVFVWV1hZWltcXV5fYGFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn+AgYKDhIWGh4iJiouMjY6PkJGSk5SVlpeYmZqbnJ2en6ChoqOkpaanqKmqq6ytrq+wsbKztLW2t7i5uru8vb6/wMHCw8TFxsfIycrLzM3Oz9DR0tPU1dbX2Nna29zd3t/g4eLj5OXm5+jp6uvs7e7v8PHy8/T19vf4+fr7/P3+/w==";
        assert_eq!(upload_bytes(&InvokeBody::Json(json!(encoded))).unwrap(), all);
        assert_eq!(upload_bytes(&InvokeBody::Json(json!([97, 98]))).unwrap(), b"ab");
        assert!(upload_bytes(&InvokeBody::Json(json!("not base64!"))).is_err());
        assert!(upload_bytes(&InvokeBody::Json(json!([300]))).is_err());
        assert!(upload_bytes(&InvokeBody::Json(json!({}))).is_err());
    }

    #[test]
    fn decodes_percent_encoded_names() {
        assert_eq!(decode_name("caf%C3%A9%20orders.csv"), "café orders.csv");
        assert_eq!(decode_name("plain.csv"), "plain.csv");
    }

    /// A fresh scratch directory under the system temp dir.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("db2e-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn launch_arguments_yield_only_existing_supported_files() {
        let dir = scratch("args");
        for f in ["orders.csv", "Book.XLSX", "flow.json", "notes.txt"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        let abs = dir.join("flow.json").to_string_lossy().into_owned();
        let args = [
            "--flag",
            "orders.csv",
            "Book.XLSX",
            "notes.txt",
            "missing.csv",
            abs.as_str(),
        ]
        .map(String::from);
        let found = paths_from_args(args, &dir);
        assert_eq!(
            found,
            vec![dir.join("orders.csv"), dir.join("Book.XLSX"), dir.join("flow.json")]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_files_the_os_handed_over_can_be_read_and_each_once() {
        let dir = scratch("claim");
        let file = dir.join("data.csv");
        std::fs::write(&file, b"a,b\n1,2\n").unwrap();
        let opened = OpenedPaths::default();
        let path = file.to_string_lossy().into_owned();
        assert!(
            opened.claim(&path).is_err(),
            "a path the OS did not hand over is refused"
        );
        assert_eq!(opened.offer(vec![file.clone()]), 1);
        assert_eq!(opened.take(), vec![path.clone()]);
        assert!(opened.take().is_empty(), "each path is handed out once");
        assert_eq!(
            read_capped(&opened.claim(&path).unwrap(), MAX_OPEN_BYTES).unwrap(),
            b"a,b\n1,2\n"
        );
        assert!(opened.claim(&path).is_err(), "and can be read once");
        assert!(read_capped(&file, 3).unwrap_err().contains("larger than"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn native_pipeline_runs() {
        let csv = "order_id,customer,city\n1,Ann,Paris\n2,Bob,Rome\n3,Ann,Paris\n";
        let result = db2e_core::pipeline::process(
            vec![InputFile {
                name: "orders.csv".into(),
                bytes: csv.as_bytes().to_vec(),
            }],
            vec![
                "Data Loader".into(),
                "FD Miner".into(),
                "Key Discovery".into(),
                "3NF".into(),
                "SQL Generator".into(),
            ],
            json!({}),
        );
        assert_eq!(result["success"], json!(true), "{result}");
        assert_eq!(result["engine"], json!("rust-native"));
    }
}
