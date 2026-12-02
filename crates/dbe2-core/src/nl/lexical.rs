//! Clause-level keyword resolver: works offline with zero model dependencies.

use crate::nl::anchors::{
    compiled_all_steps, compiled_anchors, compiled_weak_aliases, negation_re, run_words_re, trailing_negation_re,
};
use crate::workflow::operations::all_operation_names;
use crate::workflow::planner::dependency_closure;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct NlOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub run: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub dialect: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct LexicalResult {
    pub targets: Vec<String>,
    pub excluded: Vec<String>,
    pub pending: Vec<String>,
    pub options: NlOptions,
    pub confidence: String,
}

const STOPWORDS: &[&str] = &[
    "a",
    "an",
    "the",
    "it",
    "its",
    "this",
    "that",
    "these",
    "those",
    "me",
    "my",
    "you",
    "your",
    "please",
    "pls",
    "can",
    "could",
    "would",
    "will",
    "should",
    "i",
    "we",
    "us",
    "to",
    "for",
    "of",
    "on",
    "in",
    "at",
    "by",
    "with",
    "from",
    "into",
    "and",
    "or",
    "but",
    "then",
    "also",
    "after",
    "so",
    "just",
    "only",
    "up",
    "until",
    "through",
    "all",
    "everything",
    "data",
    "table",
    "file",
    "files",
    "csv",
    "thanks",
    "thank",
    "give",
    "make",
    "get",
    "let",
    "lets",
    "need",
    "want",
    "like",
    "do",
    "does",
    "is",
    "are",
    "be",
    "have",
    "has",
    "some",
];

fn is_stopword(w: &str) -> bool {
    STOPWORDS.contains(&w)
}

pub fn normalize(text: &str) -> String {
    let lower = text.to_lowercase();
    let replaced: String = lower
        .chars()
        .map(|c| match c {
            '\u{2019}' | '\u{2018}' | '`' => '\'',
            other => other,
        })
        .collect();
    re!(r"\s+").replace_all(&replaced, " ").trim().to_string()
}

pub fn split_clauses(text: &str) -> Vec<String> {
    let norm = normalize(text);
    re!(r"[.;,!?\n]+|\bbut\b|\bthen\b|\band also\b|\bafter that\b|\band\b|&|\+")
        .split(&norm)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

pub fn parse_options(text: &str) -> NlOptions {
    let t = normalize(text);
    let mut options = NlOptions::default();

    if let Some(m) = run_words_re().find(&t) {
        let prefix = &t[..m.start()];
        if !re!(r"(?i)\b(don'?t|do not|dont|never|not|without|no need( to)?|skip)\s+(\w+\s+){0,2}$").is_match(prefix) {
            options.run = Some(true);
        }
    }

    if re!(r"\bpostgres(ql)?\b").is_match(&t) {
        options.dialect = Some("postgresql".into());
    } else if re!(r"\bmysql\b|\bmaria ?db\b").is_match(&t) {
        options.dialect = Some("mysql".into());
    } else if re!(r"\bsqlite\b").is_match(&t) {
        options.dialect = Some("sqlite".into());
    } else if re!(r"\bansi\b").is_match(&t) {
        options.dialect = Some("ansi".into());
    }

    options
}

struct Hit {
    operation: &'static str,
    index: usize,
    weak: bool,
}

fn hits_in(clause: &str) -> Vec<Hit> {
    let mut hits = Vec::new();
    for anchor in compiled_anchors() {
        let mut first: Option<usize> = None;
        for re in &anchor.aliases {
            if let Some(m) = re.find(clause) {
                if first.map_or(true, |f| m.start() < f) {
                    first = Some(m.start());
                }
            }
        }
        if let Some(idx) = first {
            hits.push(Hit {
                operation: anchor.operation,
                index: idx,
                weak: false,
            });
        }
    }
    if !hits.is_empty() {
        return hits;
    }
    compiled_weak_aliases()
        .iter()
        .filter_map(|(op, re)| {
            re.find(clause).map(|m| Hit {
                operation: op,
                index: m.start(),
                weak: true,
            })
        })
        .collect()
}

fn superseded_by(op: &str) -> &'static [&'static str] {
    match op {
        "Relation Generator" => &[
            "SQL Generator",
            "ERD Generator",
            "Report Generator",
            "Relation Detector",
        ],
        "Data Loader" => &[
            "Data Cleaner",
            "Data Type Profiler",
            "Atomicity Checker",
            "Report Generator",
            "Relation Detector",
        ],
        "Key Discovery" => &["Relation Detector"],
        _ => &[],
    }
}

pub fn resolve_lexical(text: &str) -> LexicalResult {
    let options = parse_options(text);
    let mut targets: Vec<String> = Vec::new();
    let mut excluded: Vec<String> = Vec::new();
    let mut pending: Vec<String> = Vec::new();
    let mut any_weak = false;
    let mut matched_clauses = 0usize;
    let mut everything = false;

    let all_steps = compiled_all_steps();
    let neg_re = negation_re();
    let trail_re = trailing_negation_re();
    let run_re = run_words_re();
    let word_split = re!(r"[^a-z0-9']+");

    for clause in split_clauses(text) {
        let wants_all = all_steps.iter().any(|re| re.is_match(&clause));
        everything |= wants_all;

        let mut hits = hits_in(&clause);
        let present: HashSet<&str> = hits.iter().map(|h| h.operation).collect();
        hits.retain(|h| !superseded_by(h.operation).iter().any(|s| present.contains(s)));
        if hits.len() > 1 {
            hits.retain(|h| h.operation != "Data Loader");
        }

        if hits.is_empty() && wants_all {
            matched_clauses += 1;
            continue;
        }
        if hits.is_empty() {
            let content_count = word_split
                .split(&clause)
                .filter(|w| !w.is_empty() && !is_stopword(w) && !run_re.is_match(w))
                .count();
            if content_count >= 2 {
                pending.push(clause);
            }
            continue;
        }

        matched_clauses += 1;
        let negation_start = neg_re.find(&clause).map(|m| m.start());
        hits.sort_by_key(|h| h.index);
        for hit in hits {
            any_weak |= hit.weak;
            let negated = negation_start.is_some_and(|ns| ns < hit.index) || trail_re.is_match(&clause[hit.index..]);
            let list = if negated { &mut excluded } else { &mut targets };
            if !list.iter().any(|x| x == hit.operation) {
                list.push(hit.operation.to_string());
            }
        }
    }

    if everything {
        let skip: HashSet<&str> = excluded.iter().map(String::as_str).collect();
        let all: Vec<String> = all_operation_names()
            .into_iter()
            .filter(|op| {
                dependency_closure(std::slice::from_ref(op))
                    .map(|c| !c.iter().any(|d| skip.contains(d.as_str())))
                    .unwrap_or(false)
            })
            .collect();
        targets = all;
    }

    let confidence = if matched_clauses == 0 {
        "none"
    } else if !pending.is_empty() || any_weak {
        "medium"
    } else {
        "high"
    };

    LexicalResult {
        targets,
        excluded,
        pending,
        options,
        confidence: confidence.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dialect_and_run_options_with_negation() {
        let o1 = parse_options("convert to 3nf in postgres and run");
        assert_eq!(o1.dialect.as_deref(), Some("postgresql"));
        assert_eq!(o1.run, Some(true));

        let o2 = parse_options("convert to 3nf, don't run it");
        assert_eq!(o2.run, None);
    }

    #[test]
    fn handles_everything_except_exclusion() {
        let r = resolve_lexical("run all steps except 4nf");
        assert!(r.targets.contains(&"3NF".to_string()));
        assert!(r.targets.contains(&"BCNF".to_string()));
        assert!(!r.targets.contains(&"4NF".to_string()));
        assert_eq!(r.excluded, vec!["4NF".to_string()]);
    }
}
