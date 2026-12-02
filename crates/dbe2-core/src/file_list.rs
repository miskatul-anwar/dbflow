//! Workspace input file list rules: supported-name detection, duplicate/unsupported
//! classification, safe rename validation (preserving extensions & case-insensitive uniqueness),
//! and human-readable byte size formatting.

use crate::js;
use crate::spreadsheet;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    pub name: String,
    pub size: f64,
    pub last_modified: f64,
    #[serde(default)]
    pub mime_type: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct AddFilesPlan {
    pub added_indices: Vec<usize>,
    pub duplicate_indices: Vec<usize>,
    pub unsupported_indices: Vec<usize>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct RenameValidation {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub name: Option<String>,
    #[serde(default)]
    pub unchanged: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub error: Option<String>,
}

/// Extension including the leading dot (e.g. `".csv"`), or `""` if none / leading-dot-only.
pub fn extension_of(name: &str) -> String {
    match name.rfind('.') {
        Some(dot) if dot > 0 => name[dot..].to_string(),
        _ => String::new(),
    }
}

/// File name without its trailing extension.
pub fn base_name_of(name: &str) -> String {
    let ext = extension_of(name);
    if ext.is_empty() {
        name.to_string()
    } else {
        name[..name.len() - ext.len()].to_string()
    }
}

/// True for any file the pipeline can ingest: CSV, Excel/ODS spreadsheet, or `.xml` (SpreadsheetML).
pub fn is_supported_input_name(name: &str, mime_type: &str) -> bool {
    let ext = spreadsheet::ext_of(name);
    ext == "csv" || ext == "xml" || mime_type == "text/csv" || spreadsheet::is_spreadsheet_name(name)
}

fn same_file(a: &FileMeta, b: &FileMeta) -> bool {
    a.name == b.name && a.size == b.size && a.last_modified == b.last_modified
}

/// Classify incoming files into added, duplicate, or unsupported indices relative to `existing`.
pub fn plan_add_files(existing: &[FileMeta], incoming: &[FileMeta]) -> AddFilesPlan {
    let mut accepted: Vec<&FileMeta> = existing.iter().collect();
    let mut plan = AddFilesPlan::default();

    for (idx, file) in incoming.iter().enumerate() {
        if !is_supported_input_name(&file.name, &file.mime_type) {
            plan.unsupported_indices.push(idx);
        } else if accepted.iter().any(|g| same_file(file, g)) {
            plan.duplicate_indices.push(idx);
        } else {
            accepted.push(file);
            plan.added_indices.push(idx);
        }
    }
    plan
}

/// Validate renaming `existing_names[index]` to `new_name`, preserving the original extension and
/// ensuring case-insensitive uniqueness across the workspace.
pub fn validate_rename(existing_names: &[String], index: usize, new_name: &str) -> RenameValidation {
    let Some(current) = existing_names.get(index) else {
        return RenameValidation {
            ok: false,
            name: None,
            unchanged: false,
            error: Some("No such file.".into()),
        };
    };

    let ext = extension_of(current);
    let mut base = new_name.trim().to_string();
    if !ext.is_empty() && base.to_lowercase().ends_with(&ext.to_lowercase()) {
        base = base[..base.len() - ext.len()].trim().to_string();
    }
    if base.is_empty() {
        return RenameValidation {
            ok: false,
            name: None,
            unchanged: false,
            error: Some("A name is needed.".into()),
        };
    }
    if base
        .chars()
        .any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return RenameValidation {
            ok: false,
            name: None,
            unchanged: false,
            error: Some(r#"A name cannot contain \ / : * ? " < > |"#.into()),
        };
    }

    let name = format!("{base}{ext}");
    if &name == current {
        return RenameValidation {
            ok: true,
            name: Some(name),
            unchanged: true,
            error: None,
        };
    }

    let lower = name.to_lowercase();
    if existing_names
        .iter()
        .enumerate()
        .any(|(i, f)| i != index && f.to_lowercase() == lower)
    {
        return RenameValidation {
            ok: false,
            name: None,
            unchanged: false,
            error: Some(format!("Another file is already named {name}.")),
        };
    }

    RenameValidation {
        ok: true,
        name: Some(name),
        unchanged: false,
        error: None,
    }
}

/// Human-readable file size matching `formatSize(bytes)` in the UI.
pub fn format_size(bytes: f64) -> String {
    if bytes < 1024.0 {
        format!("{} B", js::num_to_string(bytes))
    } else if bytes < 1024.0 * 1024.0 {
        let digits = if bytes < 10.0 * 1024.0 { 1 } else { 0 };
        format!("{} KB", js::to_fixed(bytes / 1024.0, digits))
    } else {
        format!("{} MB", js::to_fixed(bytes / (1024.0 * 1024.0), 1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_and_base_name_rules() {
        assert_eq!(extension_of("sales.csv"), ".csv");
        assert_eq!(base_name_of("sales.csv"), "sales");
        assert_eq!(extension_of(".hidden"), "");
        assert_eq!(base_name_of(".hidden"), ".hidden");
        assert_eq!(extension_of("archive.tar.gz"), ".gz");
        assert_eq!(base_name_of("archive.tar.gz"), "archive.tar");
    }

    #[test]
    fn rename_preserves_extension_and_rejects_conflicts() {
        let list = vec!["orders.csv".into(), "customers.csv".into()];
        let r = validate_rename(&list, 0, "sales.CSV");
        assert!(r.ok);
        assert_eq!(r.name.as_deref(), Some("sales.csv"));

        let conflict = validate_rename(&list, 0, "CUSTOMERS");
        assert!(!conflict.ok);
        assert!(conflict.error.unwrap_or_default().contains("already named"));
    }

    #[test]
    fn format_size_matches_js() {
        assert_eq!(format_size(512.0), "512 B");
        assert_eq!(format_size(1536.0), "1.5 KB");
        assert_eq!(format_size(20480.0), "20 KB");
        assert_eq!(format_size(1.5 * 1024.0 * 1024.0), "1.5 MB");
    }
}
