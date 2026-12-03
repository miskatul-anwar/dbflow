//! Native desktop file copy and batch folder export.
//!
//! Avoids copying large files through the WebView ("Save a copy") and performs CSV/JSON
//! serialization plus multi-file disk writes in a single background Rust task.

use crate::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::State;
#[cfg(desktop)]
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportItem {
    pub name: String,
    #[serde(rename = "type", default)]
    pub file_type: Option<String>,
    pub content: Value,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportFolderResult {
    pub dir: String,
    pub count: usize,
}

/// Strip directory components and replace Windows/macOS-unsafe filename characters.
pub fn sanitize_export_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    if cleaned.trim().is_empty() || cleaned == "." || cleaned == ".." {
        "file".into()
    } else {
        cleaned
    }
}

/// Convert an `ExportItem` payload into UTF-8 bytes using `dbe2_core` for structured CSV rows.
pub fn serialize_export_item(item: &ExportItem) -> Result<Vec<u8>, String> {
    match &item.content {
        Value::String(s) => Ok(s.as_bytes().to_vec()),
        Value::Array(_) if item.file_type.as_deref() == Some("csv") => {
            let csv = dbe2_core::call("ddl.rowsToCsv", json!([item.content]))?;
            let text = csv
                .as_str()
                .ok_or_else(|| "engine returned non-string CSV output".to_string())?;
            Ok(text.as_bytes().to_vec())
        }
        other => {
            let text = serde_json::to_string_pretty(other).map_err(|e| e.to_string())?;
            Ok(text.into_bytes())
        }
    }
}

/// Serialize every item in parallel (rayon): CSV conversion of large row sets is the expensive part of an export.
/// Returns each item's target path and bytes, in order, or the first item's error.
pub fn serialize_export_items(dir: &Path, items: &[ExportItem]) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    use rayon::prelude::*;
    items
        .par_iter()
        .map(|item| Ok((dir.join(sanitize_export_name(&item.name)), serialize_export_item(item)?)))
        .collect()
}

/// Write all `items` into `dir`, returning the number of files written. Serialization runs on rayon's pool (off the
/// async runtime); the files are then written concurrently as tokio tasks.
pub async fn write_export_items(dir: PathBuf, items: Vec<ExportItem>) -> Result<usize, String> {
    let count = items.len();
    let serialized = tokio::task::spawn_blocking(move || serialize_export_items(&dir, &items))
        .await
        .map_err(|e| e.to_string())??;
    // Two items that sanitize to the same name: the later one wins, as when the files were written one by one.
    let mut by_path: HashMap<PathBuf, Vec<u8>> = HashMap::with_capacity(serialized.len());
    let mut order = Vec::with_capacity(serialized.len());
    for (target, bytes) in serialized {
        if by_path.insert(target.clone(), bytes).is_none() {
            order.push(target);
        }
    }
    let mut writes = tokio::task::JoinSet::new();
    for target in order {
        let bytes = by_path.remove(&target).unwrap_or_default();
        writes.spawn(async move {
            tokio::fs::write(&target, bytes)
                .await
                .map_err(|e| format!("failed to write {}: {e}", target.display()))
        });
    }
    while let Some(done) = writes.join_next().await {
        done.map_err(|e| e.to_string())??;
    }
    Ok(count)
}

/// Zero-copy "Save a copy" for an OS-authorized file: asks where to save and copies directly on disk.
#[cfg(desktop)]
#[tauri::command]
pub async fn copy_allowed_file(
    path: String,
    suggested_name: String,
    app: AppHandle,
    engine: State<'_, Engine>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let src = PathBuf::from(&path);
    if !engine.is_allowed(&src) {
        return Err("only files opened or dropped from the system can be copied".into());
    }
    let clean_name = sanitize_export_name(&suggested_name);
    let ext = Path::new(&clean_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());

    let mut dialog = app.dialog().file();
    if let Ok(dl) = app.path().download_dir() {
        dialog = dialog.set_directory(dl);
    }
    dialog = dialog.set_file_name(&clean_name);
    if let Some(ref e) = ext {
        dialog = dialog.add_filter(format!("{} file", e.to_uppercase()), &[e.as_str()]);
    }

    let (tx, rx) = std::sync::mpsc::channel::<Option<PathBuf>>();
    dialog.save_file(move |picked| {
        let _ = tx.send(picked.and_then(|f| f.as_path().map(Path::to_path_buf)));
    });
    let Some(dest) = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };

    let dest_str = dest.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || std::fs::copy(&src, &dest))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(dest_str))
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn copy_allowed_file(
    _path: String,
    _suggested_name: String,
    _engine: State<'_, Engine>,
) -> Result<Option<String>, String> {
    Err("native file copy is only available on desktop builds".into())
}

/// Export multiple generated files into one user-picked folder in a single background Rust task.
#[cfg(desktop)]
#[tauri::command]
pub async fn export_files_to_folder(
    files: Vec<ExportItem>,
    app: AppHandle,
) -> Result<Option<ExportFolderResult>, String> {
    use tauri_plugin_dialog::DialogExt;

    if files.is_empty() {
        return Ok(None);
    }
    let mut dialog = app.dialog().file();
    if let Ok(dl) = app.path().download_dir() {
        dialog = dialog.set_directory(dl);
    }
    let (tx, rx) = std::sync::mpsc::channel::<Option<PathBuf>>();
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked.and_then(|f| f.as_path().map(Path::to_path_buf)));
    });
    let Some(dir) = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };

    let dir_str = dir.to_string_lossy().into_owned();
    let count = write_export_items(dir, files).await?;
    Ok(Some(ExportFolderResult { dir: dir_str, count }))
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn export_files_to_folder(_files: Vec<ExportItem>) -> Result<Option<ExportFolderResult>, String> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dbe2-export-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitizes_unsafe_filenames() {
        assert_eq!(sanitize_export_name("C:\\dir\\a:b*c?.csv"), "a_b_c_.csv");
        assert_eq!(sanitize_export_name("../../schema.sql"), "schema.sql");
        assert_eq!(sanitize_export_name(".."), "file");
        assert_eq!(sanitize_export_name(""), "file");
    }

    #[test]
    fn writes_string_csv_rows_and_json_items() {
        let dir = scratch("batch");
        let items = vec![
            ExportItem {
                name: "schema.sql".into(),
                file_type: Some("sql".into()),
                content: json!("CREATE TABLE t (id INT);"),
            },
            ExportItem {
                name: "users.csv".into(),
                file_type: Some("csv".into()),
                content: json!([
                    { "id": 1, "name": "Ann, Jr." },
                    { "id": 2, "name": "Bob" }
                ]),
            },
            ExportItem {
                name: "meta.json".into(),
                file_type: Some("json".into()),
                content: json!({ "ok": true }),
            },
        ];

        let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
        let count = runtime.block_on(write_export_items(dir.clone(), items)).unwrap();
        assert_eq!(count, 3);
        assert_eq!(
            std::fs::read_to_string(dir.join("schema.sql")).unwrap(),
            "CREATE TABLE t (id INT);"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("users.csv")).unwrap(),
            "id,name\n1,\"Ann, Jr.\"\n2,Bob"
        );
        assert!(std::fs::read_to_string(dir.join("meta.json"))
            .unwrap()
            .contains("\"ok\": true"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn later_items_win_when_names_collide() {
        let dir = scratch("collide");
        let item = |name: &str, text: &str| ExportItem {
            name: name.into(),
            file_type: None,
            content: json!(text),
        };
        let items = vec![
            item("a/x.txt", "first"),
            item("y.txt", "other"),
            item("b\\x.txt", "second"),
        ];
        let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
        assert_eq!(runtime.block_on(write_export_items(dir.clone(), items)).unwrap(), 3);
        assert_eq!(std::fs::read_to_string(dir.join("x.txt")).unwrap(), "second");
        assert_eq!(std::fs::read_to_string(dir.join("y.txt")).unwrap(), "other");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
