//! The main window and, on macOS, the menu bar.
//!
//! The window is built here rather than by Tauri at startup (`"create": false` in `tauri.conf.json`) so its material
//! can depend on the OS version:
//!   - Windows 11: Mica behind the tab strip (a transparent window with the Mica effect);
//!   - macOS: vibrancy behind the tab strip, with the title bar overlaid on the content (traffic lights over the tabs);
//!   - Windows 10, Linux, Android: the window as configured, opaque.
//!
//! The page learns which through `window.__DB2E_SHELL__` (see `src/services/shellInfo.ts`), so its CSS only lets the
//! material through where there is one.

use tauri::{App, WebviewWindowBuilder};

/// The material the window chrome shows through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Material {
    Opaque,
    Mica,
    Vibrancy,
}

impl Material {
    pub fn as_str(self) -> &'static str {
        match self {
            Material::Opaque => "",
            Material::Mica => "mica",
            Material::Vibrancy => "vibrancy",
        }
    }
}

/// Mica needs Windows 11 (build 22000 or later); macOS always has vibrancy; elsewhere the window stays opaque.
pub fn material_for(os: &str, windows_build: u32) -> Material {
    match os {
        "windows" if windows_build >= 22000 => Material::Mica,
        "macos" => Material::Vibrancy,
        _ => Material::Opaque,
    }
}

/// The script that tells the page which material and platform it runs on, before any of its own code.
pub fn init_script(material: Material, platform: &str) -> String {
    format!(
        "window.__DB2E_SHELL__={{material:{:?},platform:{:?}}};",
        material.as_str(),
        platform
    )
}

/// Build the main window from its configuration, with the material that suits this OS.
pub fn create_main_window(app: &App) -> tauri::Result<()> {
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() else {
        return Ok(());
    };
    let builder = WebviewWindowBuilder::from_config(app.handle(), &config)?;

    #[cfg(target_os = "windows")]
    let windows_build = windows_version::OsVersion::current().build;
    #[cfg(not(target_os = "windows"))]
    let windows_build = 0;
    let material = material_for(std::env::consts::OS, windows_build);

    #[cfg(target_os = "windows")]
    let builder = if material == Material::Mica {
        use tauri::window::{Color, Effect, EffectsBuilder};
        builder
            .transparent(true)
            .background_color(Color(0, 0, 0, 0))
            .effects(EffectsBuilder::new().effect(Effect::Mica).build())
    } else {
        builder
    };

    #[cfg(target_os = "macos")]
    let builder = if material == Material::Vibrancy {
        use tauri::window::{Color, Effect, EffectState, EffectsBuilder};
        use tauri::{LogicalPosition, TitleBarStyle};
        builder
            .transparent(true)
            .background_color(Color(0, 0, 0, 0))
            .title_bar_style(TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(LogicalPosition::new(14.0, 19.0))
            .effects(
                EffectsBuilder::new()
                    .effect(Effect::Sidebar)
                    .state(EffectState::FollowsWindowActiveState)
                    .build(),
            )
    } else {
        builder
    };

    let window = builder
        .initialization_script(init_script(material, std::env::consts::OS))
        .build()?;

    #[cfg(desktop)]
    {
        use tauri::{DragDropEvent, Emitter, WindowEvent};
        let handle = app.handle().clone();
        window.on_window_event(move |event| {
            if let WindowEvent::DragDrop(dd) = event {
                match dd {
                    DragDropEvent::Enter { .. } => {
                        let _ = handle.emit("drag-drop-hover", true);
                    }
                    DragDropEvent::Leave => {
                        let _ = handle.emit("drag-drop-hover", false);
                    }
                    DragDropEvent::Drop { paths, .. } => {
                        let _ = handle.emit("drag-drop-hover", false);
                        let valid: Vec<std::path::PathBuf> = paths
                            .iter()
                            .filter(|p| p.is_file() && crate::openable(p))
                            .cloned()
                            .collect();
                        if !valid.is_empty() {
                            crate::deliver_opened(&handle, valid);
                        }
                    }
                    _ => {}
                }
            }
        });
    }

    Ok(())
}

/// The macOS menu bar. Menu items the page handles are sent to it as a `menu` event with the item's id; opening files
/// goes through the system dialog here and then the same path as files opened from Finder.
#[cfg(target_os = "macos")]
pub fn install_menu(app: &App) -> tauri::Result<()> {
    use tauri::menu::{AboutMetadataBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let h = app.handle();
    let item = |id: &str, text: &str, accel: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, text);
        match accel {
            Some(a) => b.accelerator(a),
            None => b,
        }
        .build(h)
    };
    let about = AboutMetadataBuilder::new()
        .name(Some("DB2E"))
        .version(Some(app.package_info().version.to_string()))
        .website(Some("https://github.com/monks-lab/db2e"))
        .build();
    let app_menu = SubmenuBuilder::new(h, "DB2E")
        .about(Some(about))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(h, "File")
        .item(&item("new-workspace", "New Workspace", Some("CmdOrCtrl+T"))?)
        .item(&item("open-workflow", "Open Workflow…", Some("CmdOrCtrl+O"))?)
        .item(&item("add-files", "Add Files…", Some("CmdOrCtrl+Shift+O"))?)
        .separator()
        .item(&item("save-workflow", "Save Workflow…", Some("CmdOrCtrl+S"))?)
        .separator()
        .item(&item("close-workspace", "Close Workspace", Some("CmdOrCtrl+W"))?)
        .build()?;
    let edit = SubmenuBuilder::new(h, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(h, "View")
        .item(&item("toggle-sidebar", "Toggle Menu Sidebar", Some("CmdOrCtrl+B"))?)
        .item(&item("toggle-theme", "Toggle Dark Mode", Some("CmdOrCtrl+Shift+L"))?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(h, "Window").minimize().maximize().build()?;
    let help = SubmenuBuilder::new(h, "Help")
        .item(&item("help-github", "DB2E on GitHub", None)?)
        .item(&item("help-issue", "Report a Bug…", None)?)
        .build()?;
    let menu = MenuBuilder::new(h)
        .items(&[&app_menu, &file, &edit, &view, &window, &help])
        .build()?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| on_menu(app, event.id().as_ref()));
    Ok(())
}

#[cfg(target_os = "macos")]
fn on_menu(app: &tauri::AppHandle, id: &str) {
    use tauri::Emitter;
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_opener::OpenerExt;

    let picked = |app: &tauri::AppHandle, files: Vec<tauri_plugin_dialog::FilePath>| {
        let paths = files
            .into_iter()
            .filter_map(|f| f.as_path().map(std::path::Path::to_path_buf))
            .filter(|p| crate::openable(p))
            .collect();
        crate::deliver_opened(app, paths);
    };
    match id {
        "open-workflow" => {
            let handle = app.clone();
            app.dialog()
                .file()
                .add_filter("DB2E workflow", &["json"])
                .pick_file(move |f| picked(&handle, f.into_iter().collect()));
        }
        "add-files" => {
            let handle = app.clone();
            let data: Vec<&str> = crate::OPENABLE.iter().copied().filter(|e| *e != "json").collect();
            app.dialog()
                .file()
                .add_filter("Data files", &data)
                .pick_files(move |f| picked(&handle, f.unwrap_or_default()));
        }
        "help-github" => {
            let _ = app.opener().open_url("https://github.com/monks-lab/db2e", None::<&str>);
        }
        "help-issue" => {
            let _ = app
                .opener()
                .open_url("https://github.com/monks-lab/db2e/issues/new/choose", None::<&str>);
        }
        other => {
            let _ = app.emit("menu", other);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mica_only_on_windows_11_vibrancy_on_macos() {
        assert_eq!(material_for("windows", 22631), Material::Mica);
        assert_eq!(material_for("windows", 22000), Material::Mica);
        assert_eq!(material_for("windows", 19045), Material::Opaque); // Windows 10
        assert_eq!(material_for("macos", 0), Material::Vibrancy);
        assert_eq!(material_for("linux", 0), Material::Opaque);
        assert_eq!(material_for("android", 0), Material::Opaque);
    }

    #[test]
    fn init_script_is_a_plain_assignment() {
        assert_eq!(
            init_script(Material::Mica, "windows"),
            r#"window.__DB2E_SHELL__={material:"mica",platform:"windows"};"#
        );
        assert_eq!(
            init_script(Material::Opaque, "linux"),
            r#"window.__DB2E_SHELL__={material:"",platform:"linux"};"#
        );
    }
}
