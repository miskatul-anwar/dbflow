//! Relation ids and names (source, user, model or placeholder).

use crate::identifiers::{sanitize_identifier, IdentifierRegistry};
use crate::js;
use crate::types::{same_set, Relation};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::cell::Cell as StdCell;
use std::collections::HashMap;

pub const NAMING_MODEL_ID: &str = "HuggingFaceTB/SmolLM2-360M-Instruct";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

const PROMPT_EXAMPLES: &[(&[&str], &str)] = &[
    (
        &["emp_no", "first_name", "last_name", "hire_date", "salary"],
        "Employee",
    ),
    (&["order_id", "product_id", "quantity", "unit_price"], "Order line"),
    (&["isbn", "title", "author", "publisher"], "Book"),
    (&["student_id", "course_id", "grade"], "Enrollment"),
    (&["dept_code", "dept_name", "building"], "Department"),
];

fn ask_columns(columns: &[String]) -> String {
    format!(
        "Database table columns: {}\n\nName this table with one singular noun phrase of one to three words. Reply with only the name.",
        columns.join(", ")
    )
}

/// Builds the few-shot chat prompt for the on-device naming model (columns only; never row values).
pub fn naming_messages(columns: &[String]) -> Vec<ChatMessage> {
    let mut messages = Vec::with_capacity(2 + PROMPT_EXAMPLES.len() * 2);
    messages.push(ChatMessage {
        role: "system".into(),
        content: "You name database tables.".into(),
    });
    for (cols, answer) in PROMPT_EXAMPLES {
        let owned: Vec<String> = cols.iter().map(|c| (*c).to_string()).collect();
        messages.push(ChatMessage {
            role: "user".into(),
            content: ask_columns(&owned),
        });
        messages.push(ChatMessage {
            role: "assistant".into(),
            content: (*answer).to_string(),
        });
    }
    messages.push(ChatMessage {
        role: "user".into(),
        content: ask_columns(columns),
    });
    messages
}

thread_local! {
    static COUNTER: StdCell<u64> = const { StdCell::new(0) };
}

/// Start numbering again (once per analysis run).
pub fn reset_relation_ids() {
    COUNTER.with(|c| c.set(0));
}

/// Continue numbering on this thread from `base` (each file of a parallel run has its own block).
pub fn set_relation_id_base(base: u64) {
    COUNTER.with(|c| c.set(base));
}

/// An opaque id for a new relation.
pub fn new_relation_id() -> String {
    COUNTER.with(|c| {
        let n = c.get() + 1;
        c.set(n);
        format!("relation_{n}")
    })
}

fn norm(s: &str) -> String {
    js::trim(s).to_lowercase()
}

/// Identifies a relation by what it contains.
pub fn relation_signature(table_name: &str, attributes: &[String], primary_key: &[String]) -> String {
    let mut attrs: Vec<String> = attributes.iter().map(|a| norm(a)).collect();
    js::sort_strings(&mut attrs);
    let mut key: Vec<String> = primary_key.iter().map(|a| norm(a)).collect();
    js::sort_strings(&mut key);
    format!("{}|{}|{}", norm(table_name), attrs.join(","), key.join(","))
}

/// Validates a model answer; `None` when it is not a usable name.
pub fn clean_model_name(raw: &str, columns: &[String]) -> Option<String> {
    let first = re!(r"\r?\n").split(raw).next().unwrap_or("");
    let s = re!(r#"^["'`“”‘’\s]+|["'`“”‘’.!?:;,\s]+$"#).replace_all(first, "");
    let s = re!(r"\s+").replace_all(&s, " ");
    let s = js::trim(&s).to_string();
    let s = re!(r"(?i)\s+table$").replace(&s, "").to_string();
    let len = js::len16(&s);
    if !(2..=40).contains(&len) {
        return None;
    }
    if re!(r"[0-9:=,;()\[\]{}<>|/\\]").is_match(&s) {
        return None;
    }
    if s.split(' ').count() > 4 {
        return None;
    }
    if re!(r"(?i)^(the|a|an|this|these|one|there|it|here|name|table)\b").is_match(&s) {
        return None;
    }
    let compact = |x: &str| {
        x.to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            .collect::<String>()
    };
    if columns.iter().any(|c| compact(c) == compact(&s)) {
        return None;
    }
    if !re!(r"[A-Za-z]").is_match(&s) {
        return None;
    }
    let mut chars = s.chars();
    let first = chars
        .next()
        .map(|c| c.to_uppercase().collect::<String>())
        .unwrap_or_default();
    Some(format!("{first}{}", chars.as_str()))
}

#[derive(Clone, Debug)]
pub struct ChosenName {
    pub text: String,
    pub source: String,
}

/// Index of the relation that keeps the table's own name.
pub fn main_of(set: &[Relation], primary_key: &[String]) -> Option<usize> {
    let held = |r: &Relation| primary_key.iter().filter(|k| r.attributes.contains(k)).count() as i64;
    let mut idx: Vec<usize> = (0..set.len()).collect();
    idx.sort_by(|&a, &b| {
        let (ra, rb) = (&set[a], &set[b]);
        (held(rb) - held(ra))
            .cmp(&0)
            .then(
                (same_set(&rb.primary_key, primary_key) as i64 - same_set(&ra.primary_key, primary_key) as i64).cmp(&0),
            )
            .then((rb.primary_key.len() as i64 - ra.primary_key.len() as i64).cmp(&0))
            .then((rb.attributes.len() as i64 - ra.attributes.len() as i64).cmp(&0))
    });
    idx.first().copied()
}

/// Gives every relation in one set its final name and rewrites foreign-key targets.
pub fn name_relation_set(
    set: &mut [Relation],
    table_name: &str,
    primary_key: &[String],
    chosen: Option<&HashMap<String, ChosenName>>,
    registry: &mut IdentifierRegistry,
) {
    if set.is_empty() {
        return;
    }
    let main = main_of(set, primary_key);
    let decided: Vec<(String, String)> = set
        .iter()
        .enumerate()
        .map(|(i, r)| {
            if Some(i) == main {
                return (table_name.to_string(), "source".to_string());
            }
            let src = r.name_source.as_deref();
            if (src == Some("model") || src == Some("user") || src == Some("rule"))
                && r.display_name.as_deref().is_some_and(|d| !d.is_empty())
            {
                return (
                    r.display_name.clone().unwrap_or_default(),
                    src.unwrap_or_default().to_string(),
                );
            }
            if let Some(pick) =
                chosen.and_then(|c| c.get(&relation_signature(table_name, &r.attributes, &r.primary_key)))
            {
                return (pick.text.clone(), pick.source.clone());
            }
            (r.name.clone(), "placeholder".to_string())
        })
        .collect();
    let mut rename: IndexMap<String, String> = IndexMap::new();
    for (r, (text, _)) in set.iter().zip(&decided) {
        rename.insert(r.name.clone(), registry.fresh(&sanitize_identifier(text)));
    }
    for r in set.iter_mut() {
        for fk in &mut r.foreign_keys {
            if let Some(n) = rename.get(&fk.references) {
                fk.references = n.clone();
            }
        }
    }
    for (r, (text, source)) in set.iter_mut().zip(decided) {
        r.display_name = if source == "placeholder" { None } else { Some(text) };
        r.name_source = Some(source);
        r.source_table = Some(table_name.to_string());
        if let Some(n) = rename.get(&r.name) {
            r.name = n.clone();
        }
    }
}

/// One table's relation sets for naming. `final_set` indexes into `sets`; `None` means an empty final set.
pub struct NamableTable<'a> {
    pub table_name: String,
    pub primary_key: Vec<String>,
    pub final_set: Option<&'a [Relation]>,
    pub others: Vec<&'a [Relation]>,
}

/// Collect user-typed names and the questions for the model.
pub fn plan_names(
    tables: &[NamableTable],
    user_names: &HashMap<String, String>,
) -> (HashMap<String, ChosenName>, IndexMap<String, Vec<String>>) {
    let mut chosen = HashMap::new();
    let mut to_ask: IndexMap<String, Vec<String>> = IndexMap::new();
    for t in tables {
        let fin = t.final_set.unwrap_or(&[]);
        let main = main_of(fin, &t.primary_key);
        for (i, r) in fin.iter().enumerate() {
            if Some(i) == main {
                continue;
            }
            let sig = relation_signature(&t.table_name, &r.attributes, &r.primary_key);
            let typed = user_names
                .get(&sig)
                .map(|s| js::trim(s).to_string())
                .filter(|s| !s.is_empty());
            if let Some(typed) = typed {
                chosen.insert(
                    sig,
                    ChosenName {
                        text: typed,
                        source: "user".into(),
                    },
                );
            } else if !to_ask.contains_key(&sig) {
                to_ask.insert(sig, r.attributes.clone());
            }
        }
        for set in &t.others {
            for r in set.iter() {
                let sig = relation_signature(&t.table_name, &r.attributes, &r.primary_key);
                let typed = user_names
                    .get(&sig)
                    .map(|s| js::trim(s).to_string())
                    .filter(|s| !s.is_empty());
                if let Some(typed) = typed {
                    chosen.entry(sig).or_insert(ChosenName {
                        text: typed,
                        source: "user".into(),
                    });
                }
            }
        }
    }
    (chosen, to_ask)
}

/// Fold model answers into the chosen names.
pub fn accept_model_names(
    chosen: &mut HashMap<String, ChosenName>,
    to_ask: &IndexMap<String, Vec<String>>,
    answers: &HashMap<String, String>,
) {
    for (sig, cols) in to_ask {
        let raw = answers.get(sig).map(|s| s.as_str()).unwrap_or("");
        if let Some(text) = clean_model_name(raw, cols) {
            chosen.insert(
                sig.clone(),
                ChosenName {
                    text,
                    source: "model".into(),
                },
            );
        }
    }
}

/// Words that only say "this is an identifier"; they are dropped from rule-based names.
const ID_WORDS: &[&str] = &[
    "id", "ids", "code", "no", "num", "nr", "number", "key", "ref", "pk", "fk",
];

/// Glued identifier suffixes commonly seen in enterprise/benchmark schemas (e.g. TPC-H `custkey`, `partkey`).
const GLUED_ID_SUFFIXES: &[&str] = &["key", "id", "no", "num", "code"];

/// Common database abbreviations expanded to readable singular nouns when standing alone as a stem.
fn expand_abbrev(w: &str) -> &str {
    match w {
        "cust" => "customer",
        "supp" => "supplier",
        "prod" => "product",
        "emp" => "employee",
        "dept" => "department",
        "cat" => "category",
        "mkt" => "market",
        "qty" => "quantity",
        "avail" => "available",
        "acct" => "account",
        "bal" => "balance",
        "ord" => "order",
        "inv" => "invoice",
        "pkg" => "package",
        "org" => "organization",
        "addr" => "address",
        "desc" => "description",
        "stat" => "status",
        "prio" => "priority",
        "ship" => "shipment",
        _ => w,
    }
}

/// Glued second words commonly fused onto a stem without underscores (e.g. `orderstatus`, `shipmode`, `mktsegment`).
const COMPOUND_TAILS: &[&str] = &[
    "priority", "instruct", "discount", "quantity", "category", "location", "extended", "segment", "comment",
    "address", "balance", "status", "number", "method", "region", "nation", "amount", "margin", "rating", "period",
    "price", "phone", "email", "state", "count", "total", "level", "class", "group", "stage", "title", "mode", "type",
    "date", "time", "name", "flag", "cost", "rate", "size", "line", "bal", "qty",
];

fn words(column: &str) -> Vec<String> {
    let spaced = re!(r"([a-z0-9])([A-Z])").replace_all(column, "$1 $2");
    re!(r"[^A-Za-z0-9]+")
        .split(&spaced)
        .filter(|w| !w.is_empty())
        .map(|w| w.to_lowercase())
        .collect()
}

/// Detect a shared short table prefix across columns (e.g. TPC-H `o_`, `l_`, `ps_`, `c_`, `s_`, `p_`).
fn common_short_prefix(columns: &[String]) -> Option<String> {
    if columns.is_empty() {
        return None;
    }
    let mut counts: HashMap<String, usize> = HashMap::new();
    for c in columns {
        let ws = words(c);
        if ws.len() >= 2 && ws[0].len() <= 3 && ws[0].chars().all(|ch| ch.is_ascii_alphabetic()) {
            *counts.entry(ws[0].clone()).or_insert(0) += 1;
        }
    }
    let (prefix, count) = counts.into_iter().max_by_key(|(_, n)| *n)?;
    // Strip the prefix if it appears on at least 2 columns (or the single column has a 1-2 char alias like `o_orderstatus`).
    if (columns.len() >= 2 && count * 2 >= columns.len()) || (columns.len() == 1 && prefix.len() <= 2) {
        Some(prefix)
    } else {
        None
    }
}

/// Split a fused lowercase token into clean domain words (`orderstatus` -> `["order", "status"]`,
/// `custkey` -> `["customer"]`, `mktsegment` -> `["market", "segment"]`).
fn refine_token(tok: &str, strip_id_suffix: bool) -> Vec<String> {
    let mut base = tok;
    if strip_id_suffix {
        for suf in GLUED_ID_SUFFIXES {
            if base.len() > suf.len() + 2 && base.ends_with(suf) {
                let stem = &base[..base.len() - suf.len()];
                // Avoid corrupting ordinary words like "monkey", "valid", "solid", "piano", "barcode"
                if !matches!(
                    base,
                    "monkey"
                        | "donkey"
                        | "turkey"
                        | "valley"
                        | "valid"
                        | "solid"
                        | "fluid"
                        | "rapid"
                        | "acid"
                        | "grid"
                        | "void"
                        | "piano"
                        | "casino"
                        | "albino"
                        | "barcode"
                        | "unicode"
                        | "decode"
                        | "encode"
                ) {
                    base = stem;
                    break;
                }
            }
        }
    }
    // Check if `base` ends with a well-known compound word tail (`orderstatus` -> `order` + `status`).
    for tail in COMPOUND_TAILS {
        if base.len() >= tail.len() + 3 && base.ends_with(tail) {
            let head = &base[..base.len() - tail.len()];
            // Do not split real single words like "discount" or "format" or "update".
            if !matches!(
                base,
                "discount"
                    | "account"
                    | "country"
                    | "update"
                    | "validate"
                    | "candidate"
                    | "estimate"
                    | "platform"
                    | "format"
                    | "username"
                    | "filename"
                    | "hostname"
                    | "database"
                    | "timeline"
                    | "pipeline"
                    | "headline"
                    | "baseline"
                    | "outline"
                    | "guideline"
                    | "forecast"
                    | "broadcast"
                    | "metadata"
                    | "software"
                    | "hardware"
                    | "warehouse"
            ) {
                let h = expand_abbrev(head);
                let t = expand_abbrev(tail);
                return vec![h.to_string(), t.to_string()];
            }
        }
    }
    vec![expand_abbrev(base).to_string()]
}

/// A name built from a relation's columns without a model: strips shared table prefixes (e.g. TPC-H `o_`, `ps_`),
/// drops identifier words (`id`, `code`, `no`, `key`, …), expands common abbreviations and fused compound words,
/// then title-cases and joins (`region_code` → "Region", `o_orderstatus` → "Order Status", `ps_partkey, ps_suppkey` → "Part Supplier").
pub fn rule_name(columns: &[String], key: &[String]) -> String {
    let prefix = common_short_prefix(columns).or_else(|| common_short_prefix(key));
    let collect = |cols: &[String]| -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for c in cols {
            let mut ws = words(c);
            if let Some(ref p) = prefix {
                if ws.len() >= 2 && &ws[0] == p {
                    ws.remove(0);
                }
            }
            while ws.len() > 1 && ws.last().is_some_and(|w| ID_WORDS.contains(&w.as_str())) {
                ws.pop();
            }
            if ws.len() == 1 && ID_WORDS.contains(&ws[0].as_str()) {
                continue;
            }
            let last_idx = ws.len().saturating_sub(1);
            for (idx, w) in ws.into_iter().enumerate() {
                for part in refine_token(&w, idx == last_idx) {
                    if !part.is_empty() && !ID_WORDS.contains(&part.as_str()) && !out.contains(&part) {
                        out.push(part);
                    }
                }
            }
        }
        out
    };
    let mut ws = collect(key);
    if ws.is_empty() {
        ws = collect(columns);
    }
    if ws.is_empty() {
        return "Relation".into();
    }
    ws.truncate(4);
    ws.iter()
        .map(|w| {
            let mut c = w.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Name every relation that has no name yet by rule (`rule_name`), using the key recorded in its
/// signature. Used when the naming model is switched off, which makes runs faster.
pub fn accept_rule_names(chosen: &mut HashMap<String, ChosenName>, to_ask: &IndexMap<String, Vec<String>>) {
    for (sig, cols) in to_ask {
        if chosen.contains_key(sig) {
            continue;
        }
        // The signature ends with the normalized key columns; map them back to the column spelling.
        let key: Vec<String> = sig
            .rsplit('|')
            .next()
            .unwrap_or("")
            .split(',')
            .filter(|k| !k.is_empty())
            .map(|k| {
                cols.iter()
                    .find(|c| norm(c) == k)
                    .cloned()
                    .unwrap_or_else(|| k.to_string())
            })
            .collect();
        chosen.insert(
            sig.clone(),
            ChosenName {
                text: rule_name(cols, &key),
                source: "rule".into(),
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn rule_names_come_from_the_key() {
        assert_eq!(
            rule_name(&s(&["region_code", "region_name"]), &s(&["region_code"])),
            "Region"
        );
        assert_eq!(
            rule_name(&s(&["order_id", "line_no", "qty"]), &s(&["order_id", "line_no"])),
            "Order Line"
        );
        assert_eq!(rule_name(&s(&["CustomerID", "City"]), &s(&["CustomerID"])), "Customer");
        assert_eq!(rule_name(&s(&["id", "city"]), &s(&["id"])), "City");
        assert_eq!(rule_name(&s(&[]), &s(&[])), "Relation");
    }

    #[test]
    fn rule_names_fill_only_missing_names() {
        let mut chosen = HashMap::new();
        chosen.insert(
            "t|a,b|a".to_string(),
            ChosenName {
                text: "Typed".into(),
                source: "user".into(),
            },
        );
        let mut ask = IndexMap::new();
        ask.insert("t|a,b|a".to_string(), s(&["a", "b"]));
        ask.insert(
            "t|carrier_code,carrier_name|carrier_code".to_string(),
            s(&["carrier_code", "carrier_name"]),
        );
        accept_rule_names(&mut chosen, &ask);
        assert_eq!(chosen["t|a,b|a"].text, "Typed");
        let c = &chosen["t|carrier_code,carrier_name|carrier_code"];
        assert_eq!((c.text.as_str(), c.source.as_str()), ("Carrier", "rule"));
    }

    #[test]
    fn rule_names_strip_table_prefixes_and_split_compound_columns() {
        // TPC-H prefixed columns that previously produced "O Orderstatus" or "Ps Partkey Ps Suppkey"
        assert_eq!(
            rule_name(&s(&["o_orderstatus", "o_orderpriority"]), &s(&["o_orderstatus"])),
            "Order Status"
        );
        assert_eq!(
            rule_name(
                &s(&["ps_partkey", "ps_suppkey", "ps_availqty"]),
                &s(&["ps_partkey", "ps_suppkey"])
            ),
            "Part Supplier"
        );
        assert_eq!(
            rule_name(&s(&["c_custkey", "c_mktsegment"]), &s(&["c_custkey"])),
            "Customer"
        );
        assert_eq!(
            rule_name(&s(&["l_shipmode", "l_shipinstruct"]), &s(&["l_shipmode"])),
            "Shipment Mode"
        );
    }
}
