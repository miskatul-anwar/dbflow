//! Native OS file ingress, path authorization, and zero-copy metadata helpers.
//!
//! Files opened from the OS ("Open with DBE₂", drag-and-drop, file dialog, or macOS File menu)
//! are authorized in `Engine::allowed_paths` so the engine can read them directly from disk on a
//! background thread (`engine_upload_path`) without copying bytes through the WebView.

use crate::Engine;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::{InvokeResponseBody, Response};
use tauri::State;
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, Manager};

/// Extensions the app opens from the OS: data files (as in the Files sidebar) and saved workflows (`.json`).
pub const OPENABLE: &[&str] = &[
    "csv", "xml", "json", "xlsx", "xlsm", "xlsb", "xltx", "xltm", "xlam", "xls", "xlt", "xla", "xlw", "ods", "ots",
    "fods",
];

/// Largest file opened from the OS: the same ceiling as an upload (100 MB).
pub const MAX_OPEN_BYTES: u64 = 100 * 1024 * 1024;

pub fn openable(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| OPENABLE.contains(&e.to_ascii_lowercase().as_str()))
}

pub fn is_workflow_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("json"))
}

/// The files among command-line arguments: flags, missing paths and unsupported types are skipped; relative paths are
/// resolved against `cwd` (the second launch's working directory, not this process's).
pub fn paths_from_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<PathBuf> {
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

pub fn read_capped(path: &Path, max: u64) -> Result<Vec<u8>, String> {
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if len > max {
        return Err(format!("the file is larger than {} MB", max / (1024 * 1024)));
    }
    std::fs::read(path).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeFileMeta {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub last_modified: u64,
}

#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFileEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub last_modified: u64,
    pub is_workflow: bool,
}

pub fn stat_native_file(path: &Path) -> Option<NativeFileMeta> {
    let meta = std::fs::metadata(path).ok()?;
    let last_modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let name = path.file_name()?.to_string_lossy().into_owned();
    Some(NativeFileMeta {
        path: path.to_string_lossy().into_owned(),
        name,
        size: meta.len(),
        last_modified,
    })
}

/// Paths the operating system handed to the app. `pending` holds those the UI has not taken yet; `allowed` those it may
/// still read via `read_opened_file` (each once).
#[derive(Default)]
pub struct OpenedPaths {
    pending: Mutex<Vec<PathBuf>>,
    allowed: Mutex<HashSet<PathBuf>>,
}

impl OpenedPaths {
    /// Queue paths for the UI; returns how many were queued.
    pub fn offer(&self, paths: Vec<PathBuf>) -> usize {
        let (Ok(mut pending), Ok(mut allowed)) = (self.pending.lock(), self.allowed.lock()) else {
            return 0;
        };
        let n = paths.len();
        for p in paths {
            pending.push(p.clone());
            allowed.insert(p);
        }
        n
    }

    pub fn take(&self) -> Vec<String> {
        self.pending
            .lock()
            .map(|mut p| {
                std::mem::take(&mut *p)
                    .into_iter()
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Drain queued paths without touching the filesystem (so callers can stat off the main thread).
    pub fn take_pending_paths(&self) -> Vec<PathBuf> {
        self.pending
            .lock()
            .map(|mut p| std::mem::take(&mut *p))
            .unwrap_or_default()
    }

    /// Turn queued paths into lightweight metadata so data files stay zero-copy (no bytes sent to WebView).
    pub fn stat_entries(paths: Vec<PathBuf>) -> Vec<OpenedFileEntry> {
        paths
            .into_iter()
            .filter_map(|p| {
                let meta = stat_native_file(&p)?;
                Some(OpenedFileEntry {
                    is_workflow: is_workflow_path(&p),
                    path: meta.path,
                    name: meta.name,
                    size: meta.size,
                    last_modified: meta.last_modified,
                })
            })
            .collect()
    }

    /// Take queued paths as lightweight metadata so data files stay zero-copy (no bytes sent to WebView).
    #[cfg(test)]
    pub fn take_entries(&self) -> Vec<OpenedFileEntry> {
        Self::stat_entries(self.take_pending_paths())
    }

    /// The path, if the OS handed it over and it has not been read yet (it can be read once).
    pub fn claim(&self, path: &str) -> Result<PathBuf, String> {
        let p = PathBuf::from(path);
        let mut allowed = self.allowed.lock().map_err(|e| e.to_string())?;
        if allowed.remove(&p) {
            Ok(p)
        } else {
            Err("only files opened from the system can be read".into())
        }
    }
}

/// Read an OS-granted file on demand (e.g. for legacy SheetJS fallback).
#[tauri::command]
pub async fn read_allowed_file(path: String, engine: State<'_, Engine>) -> Result<Response, String> {
    let p = PathBuf::from(&path);
    if !engine.is_allowed(&p) {
        return Err("only files opened or dropped from the system can be read".into());
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || read_capped(&p, MAX_OPEN_BYTES))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Response::new(InvokeResponseBody::Raw(bytes)))
}

/// Open a native file picker and return lightweight metadata (authorizing paths for zero-copy Rust reads).
#[cfg(desktop)]
#[tauri::command]
pub async fn pick_data_files(
    multiple: bool,
    app: AppHandle,
    engine: State<'_, Engine>,
) -> Result<Vec<NativeFileMeta>, String> {
    use tauri_plugin_dialog::DialogExt;
    let data_exts: Vec<&str> = OPENABLE.iter().copied().filter(|e| *e != "json").collect();
    let (tx, rx) = tokio::sync::oneshot::channel::<Vec<PathBuf>>();
    let dialog = app.dialog().file().add_filter("Data files", &data_exts);
    if multiple {
        dialog.pick_files(move |files| {
            let paths = files
                .unwrap_or_default()
                .into_iter()
                .filter_map(|f| f.as_path().map(Path::to_path_buf))
                .filter(|p| p.is_file() && openable(p))
                .collect();
            let _ = tx.send(paths);
        });
    } else {
        dialog.pick_file(move |file| {
            let paths = file
                .into_iter()
                .filter_map(|f| f.as_path().map(Path::to_path_buf))
                .filter(|p| p.is_file() && openable(p))
                .collect();
            let _ = tx.send(paths);
        });
    }
    let paths = rx.await.unwrap_or_default();
    if paths.is_empty() {
        return Ok(vec![]);
    }
    engine.allow_paths(&paths);
    let metas =
        tauri::async_runtime::spawn_blocking(move || paths.iter().filter_map(|p| stat_native_file(p)).collect())
            .await
            .map_err(|e| e.to_string())?;
    Ok(metas)
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn pick_data_files(_multiple: bool) -> Result<Vec<NativeFileMeta>, String> {
    Ok(vec![])
}

/// Paths opened from the OS that the UI has not taken yet (each path is handed out once).
#[tauri::command]
pub fn take_opened_paths(opened: State<'_, OpenedPaths>) -> Vec<String> {
    opened.take()
}

/// Zero-copy metadata for files opened/dropped from the OS (each entry is handed out once).
#[tauri::command]
pub async fn take_opened_files(opened: State<'_, OpenedPaths>) -> Result<Vec<OpenedFileEntry>, String> {
    let paths = opened.take_pending_paths();
    if paths.is_empty() {
        return Ok(vec![]);
    }
    tauri::async_runtime::spawn_blocking(move || OpenedPaths::stat_entries(paths))
        .await
        .map_err(|e| e.to_string())
}

/// The bytes of a file the OS opened with the app (used for small `.json` workflow snapshots). Refuses any other path.
#[tauri::command]
pub async fn read_opened_file(path: String, opened: State<'_, OpenedPaths>) -> Result<Response, String> {
    let p = opened.claim(&path)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || read_capped(&p, MAX_OPEN_BYTES))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Response::new(InvokeResponseBody::Raw(bytes)))
}

/// Queue files the OS opened and tell the UI to take them; bring the window forward.
#[cfg(desktop)]
pub fn deliver_opened(app: &AppHandle, paths: Vec<PathBuf>) {
    app.state::<Engine>().allow_paths(&paths);
    if app.state::<OpenedPaths>().offer(paths) > 0 {
        let _ = app.emit("opened-paths", ());
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dbe2-files-test-{name}-{}", std::process::id()));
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
    fn take_entries_returns_zero_copy_metadata_and_flags_workflows() {
        let dir = scratch("entries");
        let csv = dir.join("orders.csv");
        let flow = dir.join("pipe.JSON");
        std::fs::write(&csv, b"id,name\n1,Ann\n").unwrap();
        std::fs::write(&flow, b"{}").unwrap();

        let opened = OpenedPaths::default();
        opened.offer(vec![csv.clone(), flow.clone()]);
        let entries = opened.take_entries();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "orders.csv");
        assert_eq!(entries[0].size, 14);
        assert!(!entries[0].is_workflow);
        assert_eq!(entries[1].name, "pipe.JSON");
        assert_eq!(entries[1].size, 2);
        assert!(entries[1].is_workflow);
        assert!(opened.take_entries().is_empty(), "entries are drained once");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
