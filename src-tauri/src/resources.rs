//! Opening the bundled on-device model files (`src-tauri/resources/models/...`) on every platform.
//!
//! - Desktop (and iOS): resources are ordinary files, in the installed app or, during development, the workspace.
//! - Android: resources are APK assets (`asset://localhost/resources/...`), not files. `tauri-plugin-fs` copies an asset
//!   to the app cache and hands back a real file, which callers can read or memory-map like on desktop.

use std::fs::File;
use std::io;
use tauri::AppHandle;

/// Opens one file of a bundled model, by name.
pub type Opener = Box<dyn Fn(&str) -> io::Result<File> + Send>;

/// An opener for the model under `resources/<subdir>` whose files include `required`.
#[cfg(not(target_os = "android"))]
pub fn model_opener(app: &AppHandle, subdir: &str, required: &[&str]) -> Result<Opener, String> {
    use std::path::{Path, PathBuf};
    use tauri::Manager;

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("resources").join(subdir));
        candidates.push(res.join(subdir));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("resources").join(subdir));
        candidates.push(cwd.join("src-tauri").join("resources").join(subdir));
    }
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join(subdir));

    let dir = candidates
        .into_iter()
        .find(|d| required.iter().all(|f| d.join(f).is_file()))
        .ok_or_else(|| {
            format!("model files not found under resources/{subdir}; run `node scripts/prepare-nl-assets.mjs`")
        })?;
    Ok(Box::new(move |name| File::open(dir.join(name))))
}

/// An opener for the model under `resources/<subdir>` (APK assets; a missing file fails when it is opened).
#[cfg(target_os = "android")]
pub fn model_opener(app: &AppHandle, subdir: &str, _required: &[&str]) -> Result<Opener, String> {
    use tauri::path::BaseDirectory;
    use tauri::Manager;
    use tauri_plugin_fs::{FsExt, OpenOptions};

    let app = app.clone();
    let subdir = subdir.to_string();
    Ok(Box::new(move |name| {
        let path = app
            .path()
            .resolve(format!("resources/{subdir}/{name}"), BaseDirectory::Resource)
            .map_err(io::Error::other)?;
        let mut opts = OpenOptions::new();
        opts.read(true);
        app.fs().open(path, opts)
    }))
}

/// Reads a whole bundled file, with its name in the error.
pub fn read_all(open: &Opener, name: &str) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut buf = Vec::new();
    open(name)
        .and_then(|mut f| f.read_to_end(&mut buf))
        .map_err(|e| format!("{name}: {e}"))?;
    Ok(buf)
}
