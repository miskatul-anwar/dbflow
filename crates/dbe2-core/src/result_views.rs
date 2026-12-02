//! Result-view normalization: derives a uniform UI view model from either a single-table
//! or multi-table engine result (relations at every normal form, ERD relations, FDs, keys,
//! MVDs, QA checks, SQL DDL text, and Markdown report text).

use serde_json::{json, Value};

fn non_empty_array(v: Option<&Value>) -> Option<&Vec<Value>> {
    v.and_then(Value::as_array).filter(|arr| !arr.is_empty())
}

fn flat_map_tables(tables: &[Value], field: &str) -> Vec<Value> {
    let mut out = Vec::new();
    for t in tables {
        if let Some(arr) = t.get(field).and_then(Value::as_array) {
            out.extend(arr.iter().cloned());
        }
    }
    out
}

fn text_from_file_or_fallback(found_content: Option<&Value>, fallback: Option<&Value>) -> String {
    let raw = match found_content {
        Some(v) if !v.is_null() && v.as_str() != Some("") => Some(v),
        _ => match fallback {
            Some(v) if !v.is_null() && v.as_str() != Some("") => Some(v),
            _ => None,
        },
    };
    match raw {
        None => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => serde_json::to_string_pretty(other).unwrap_or_default(),
    }
}

/// Extract the unified view model consumed by both the desktop Output screen and mobile Results screen.
pub fn extract_result_views(results: &Value) -> Value {
    let is_multi_table = results.get("isMultiTable").and_then(Value::as_bool).unwrap_or(false);
    let multi_tables: Vec<Value> = results
        .get("tables")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let cross_table_relationships: Vec<Value> = results
        .get("crossTableRelationships")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let relation_data: Vec<Value> = if let Some(arr) = non_empty_array(results.get("relations")) {
        arr.clone()
    } else if !multi_tables.is_empty() {
        flat_map_tables(&multi_tables, "thirdNormalForm")
    } else {
        vec![]
    };

    let relations_1nf: Vec<Value> = if let Some(arr) = non_empty_array(results.get("relations1NF")) {
        arr.clone()
    } else if !multi_tables.is_empty() {
        flat_map_tables(&multi_tables, "firstNormalForm")
    } else {
        vec![]
    };

    let relations_2nf: Vec<Value> = if let Some(arr) = non_empty_array(results.get("relations2NF")) {
        arr.clone()
    } else if !multi_tables.is_empty() {
        flat_map_tables(&multi_tables, "secondNormalForm")
    } else {
        vec![]
    };

    let relations_bcnf: Vec<Value> = if let Some(arr) = non_empty_array(results.get("bcnf")) {
        arr.clone()
    } else if !multi_tables.is_empty() {
        flat_map_tables(&multi_tables, "bcnf")
    } else {
        vec![]
    };

    let relations_4nf: Vec<Value> = if let Some(arr) = non_empty_array(results.get("relations4NF")) {
        arr.clone()
    } else if !multi_tables.is_empty() {
        flat_map_tables(&multi_tables, "fourthNormalForm")
    } else {
        vec![]
    };

    let mvds: Vec<Value> = if let Some(arr) = results.get("multivaluedDependencies").and_then(Value::as_array) {
        arr.clone()
    } else {
        flat_map_tables(&multi_tables, "multivaluedDependencies")
    };

    let erd_relations: Vec<Value> = if let Some(arr) = non_empty_array(results.get("relations")) {
        arr.clone()
    } else if !relations_bcnf.is_empty() {
        relations_bcnf.clone()
    } else {
        relation_data.clone()
    };

    let erd_content = results
        .get("erdContent")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| results.get("erdDiagram").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();

    let cardinality_analysis = results
        .get("cardinalityAnalysis")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!({}));
    let lossless_check = results.get("losslessCheck").cloned().unwrap_or(Value::Null);
    let dependency_preservation = results.get("dependencyPreservation").cloned().unwrap_or(Value::Null);

    let output_files = results.get("outputFiles").and_then(Value::as_array);

    let fd_data: Vec<Value> = if let Some(arr) = results.get("functionalDependencies").and_then(Value::as_array) {
        arr.clone()
    } else if !multi_tables.is_empty() {
        let mut out = Vec::new();
        for t in &multi_tables {
            let table_name = t.get("tableName").cloned().unwrap_or(Value::Null);
            if let Some(fds) = t.get("functionalDependencies").and_then(Value::as_array) {
                for fd in fds {
                    if let Some(obj) = fd.as_object() {
                        let mut copy = obj.clone();
                        copy.insert("table".into(), table_name.clone());
                        out.push(Value::Object(copy));
                    } else {
                        out.push(fd.clone());
                    }
                }
            }
        }
        out
    } else if let Some(files) = output_files {
        files
            .iter()
            .find(|f| {
                f.get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|n| n.contains("functional_dependencies"))
                    && f.get("type").and_then(Value::as_str) == Some("json")
            })
            .and_then(|f| f.get("content"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    } else {
        vec![]
    };

    let key_data: Value = if results.get("candidateKeys").is_some_and(|v| !v.is_null())
        || results.get("primaryKey").is_some_and(|v| !v.is_null())
    {
        let keys: Vec<Value> = results
            .get("candidateKeys")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .map(|k| k.get("attributes").cloned().unwrap_or_else(|| k.clone()))
                    .collect()
            })
            .unwrap_or_default();
        json!({ "candidateKeys": keys, "superkeys": [] })
    } else if !multi_tables.is_empty() {
        let keys = flat_map_tables(&multi_tables, "candidateKeys");
        if !keys.is_empty() {
            let mapped: Vec<Value> = keys
                .into_iter()
                .map(|k| k.get("attributes").cloned().unwrap_or(k))
                .collect();
            json!({ "candidateKeys": mapped, "superkeys": [] })
        } else if let Some(files) = output_files {
            files
                .iter()
                .find(|f| {
                    f.get("name")
                        .and_then(Value::as_str)
                        .is_some_and(|n| n.contains("keys_analysis"))
                        && f.get("type").and_then(Value::as_str) == Some("json")
                })
                .and_then(|f| f.get("content"))
                .cloned()
                .unwrap_or(Value::Null)
        } else {
            Value::Null
        }
    } else if let Some(files) = output_files {
        files
            .iter()
            .find(|f| {
                f.get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|n| n.contains("keys_analysis"))
                    && f.get("type").and_then(Value::as_str) == Some("json")
            })
            .and_then(|f| f.get("content"))
            .cloned()
            .unwrap_or(Value::Null)
    } else {
        Value::Null
    };

    let sql_found = output_files
        .and_then(|files| {
            files
                .iter()
                .find(|f| f.get("type").and_then(Value::as_str) == Some("sql"))
        })
        .and_then(|f| f.get("content"));
    let sql_content = text_from_file_or_fallback(sql_found, results.get("sqlStatements"));

    let report_found = output_files
        .and_then(|files| {
            files.iter().find(|f| {
                f.get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|n| n.contains("report"))
            })
        })
        .and_then(|f| f.get("content"));
    let report_content = text_from_file_or_fallback(report_found, results.get("reportMarkdown"));

    json!({
        "isMultiTable": is_multi_table,
        "multiTables": multi_tables,
        "crossTableRelationships": cross_table_relationships,
        "relationData": relation_data,
        "relations1NF": relations_1nf,
        "relations2NF": relations_2nf,
        "relationsBCNF": relations_bcnf,
        "relations4NF": relations_4nf,
        "mvds": mvds,
        "erdRelations": erd_relations,
        "erdContent": erd_content,
        "cardinalityAnalysis": cardinality_analysis,
        "losslessCheck": lossless_check,
        "dependencyPreservation": dependency_preservation,
        "fdData": fd_data,
        "keyData": key_data,
        "sqlFile": { "content": sql_content },
        "reportFile": { "content": report_content },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_empty_and_multi_table_views() {
        let empty = extract_result_views(&Value::Null);
        assert_eq!(empty["isMultiTable"], json!(false));
        assert_eq!(empty["sqlFile"]["content"], json!(""));
        assert_eq!(empty["reportFile"]["content"], json!(""));

        let multi = json!({
            "isMultiTable": true,
            "tables": [
                {
                    "tableName": "orders",
                    "thirdNormalForm": [{ "name": "orders" }],
                    "functionalDependencies": [{ "lhs": ["id"], "rhs": ["total"] }],
                    "candidateKeys": [{ "attributes": ["id"] }]
                }
            ],
            "outputFiles": [
                { "name": "schema.sql", "type": "sql", "content": "CREATE TABLE orders (id INT);" }
            ]
        });
        let views = extract_result_views(&multi);
        assert_eq!(views["relationData"].as_array().unwrap().len(), 1);
        assert_eq!(views["fdData"][0]["table"], json!("orders"));
        assert_eq!(views["keyData"]["candidateKeys"], json!([["id"]]));
        assert_eq!(views["sqlFile"]["content"], json!("CREATE TABLE orders (id INT);"));
    }
}
