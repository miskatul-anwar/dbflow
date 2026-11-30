//! Input hygiene for natural-language requests: Unicode NFKC/NFD normalization, control/zero-width
//! stripping, punctuation unification, length bounding, and conservative `strsim::osa_distance`
//! typo repair against the alias vocabulary.

use crate::nl::anchors::ANCHORS;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

pub const MAX_INPUT_CHARS: usize = 400;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct PreparedInput {
    pub text: String,
    pub truncated: bool,
    pub corrections: Vec<(String, String)>,
}

const BASE_VOCAB: &[&str] = &[
    "normalize",
    "normalise",
    "normalization",
    "normalisation",
    "denormalize",
    "dependency",
    "dependencies",
    "functional",
    "foreign",
    "cardinality",
    "lossless",
    "preservation",
    "preserve",
    "preserved",
    "diagram",
    "entity",
    "relationship",
    "relationships",
    "boyce",
    "atomic",
    "atomicity",
    "profile",
    "profiler",
    "classify",
    "classifier",
    "report",
    "summary",
    "summarize",
    "summarise",
    "generate",
    "second",
    "third",
    "first",
    "normal",
    "candidate",
    "primary",
    "composite",
    "clean",
    "cleaning",
    "duplicate",
    "duplicates",
    "postgres",
    "postgresql",
    "mysql",
    "sqlite",
    "schema",
    "tables",
    "transitive",
    "partial",
    "determinants",
    "datatypes",
    "multivalued",
    "sanitize",
    "ingest",
    "import",
    "upload",
    "discovery",
    "detect",
    "mermaid",
    "documentation",
    "execute",
    "skip",
    "without",
    "exclude",
    "relations",
    "relation",
];

struct Vocab {
    words: Vec<String>,
    set: HashSet<String>,
}

fn vocab() -> &'static Vocab {
    static CACHE: OnceLock<Vocab> = OnceLock::new();
    CACHE.get_or_init(|| {
        let mut words: Vec<String> = Vec::new();
        let mut set: HashSet<String> = HashSet::new();
        for &w in BASE_VOCAB {
            if set.insert(w.to_string()) {
                words.push(w.to_string());
            }
        }
        let re = re!(r"[a-z]{6,}");
        for anchor in ANCHORS {
            for alias in anchor.aliases {
                for m in re.find_iter(alias) {
                    let w = m.as_str();
                    if set.insert(w.to_string()) {
                        words.push(w.to_string());
                    }
                }
            }
        }
        Vocab { words, set }
    })
}

/// Optimal-string-alignment distance (insert, delete, substitute, adjacent swap), capped.
/// Backed by `strsim::osa_distance`.
pub fn edit_distance(a: &str, b: &str, cap: usize) -> usize {
    let len_a = a.chars().count();
    let len_b = b.chars().count();
    if len_a.abs_diff(len_b) > cap {
        return cap + 1;
    }
    strsim::osa_distance(a, b)
}

/// The single vocabulary word within the allowed OSA distance of `word`, or `None` if none or ambiguous.
pub fn repair_word(word: &str) -> Option<String> {
    let v = vocab();
    let char_len = word.chars().count();
    if char_len < 6 || v.set.contains(word) || word.bytes().any(|b| b.is_ascii_digit()) {
        return None;
    }
    let limit = if char_len >= 9 { 2 } else { 1 };
    let mut best: Option<&str> = None;
    let mut best_d = limit + 1;
    let mut tie = false;

    for candidate in &v.words {
        let dist = edit_distance(word, candidate, limit);
        if dist < best_d {
            best = Some(candidate.as_str());
            best_d = dist;
            tie = false;
        } else if dist == best_d && best != Some(candidate.as_str()) {
            tie = true;
        }
    }
    if tie {
        None
    } else {
        best.map(String::from)
    }
}

fn is_zero_width(c: char) -> bool {
    matches!(
        c,
        '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'
    )
}

fn is_control(c: char) -> bool {
    matches!(
        c,
        '\u{0000}'..='\u{0008}'
            | '\u{000b}'
            | '\u{000c}'
            | '\u{000e}'..='\u{001f}'
            | '\u{007f}'..='\u{009f}'
            | '\u{2028}'
            | '\u{2029}'
    )
}

fn slice_utf16_prefix(s: &str, max_units: usize) -> &str {
    let mut units = 0usize;
    let mut end = 0usize;
    for (idx, ch) in s.char_indices() {
        let w = ch.len_utf16();
        if units + w > max_units {
            break;
        }
        units += w;
        end = idx + ch.len_utf8();
    }
    &s[..end]
}

pub fn prepare_input(raw: Option<&str>) -> PreparedInput {
    let Some(raw) = raw else {
        return PreparedInput::default();
    };

    // 1. NFKC, strip zero-width, replace control chars with space.
    let mut cleaned = String::with_capacity(raw.len());
    for c in raw.nfkc() {
        if is_zero_width(c) {
            continue;
        }
        if is_control(c) {
            cleaned.push(' ');
        } else {
            cleaned.push(c);
        }
    }

    // 2. NFD, strip combining accents, unify dashes and quotes.
    let mut unified = String::with_capacity(cleaned.len());
    for c in cleaned.nfd() {
        if ('\u{0300}'..='\u{036f}').contains(&c) {
            continue;
        }
        let mapped = match c {
            '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
            '\u{2018}' | '\u{2019}' | '\u{201b}' | '`' | '\u{00b4}' => '\'',
            '\u{201c}' | '\u{201d}' => '"',
            other => other,
        };
        unified.push(mapped);
    }

    // 3. Collapse whitespace and trim.
    let mut text = re!(r"\s+").replace_all(&unified, " ").trim().to_string();
    if !re!(r"[\p{L}\p{N}]").is_match(&text) {
        return PreparedInput::default();
    }

    // 4. Bound length to MAX_INPUT_CHARS (UTF-16 code units, matching JS String.length).
    let mut truncated = false;
    if text.encode_utf16().count() > MAX_INPUT_CHARS {
        let prefix = slice_utf16_prefix(&text, MAX_INPUT_CHARS);
        let word_trimmed = re!(r"\S*$").replace(prefix, "").trim().to_string();
        text = if word_trimmed.is_empty() {
            prefix.to_string()
        } else {
            word_trimmed
        };
        truncated = true;
    }

    // 5. Conservative typo repair on ASCII alphabetic words.
    let mut corrections: Vec<(String, String)> = Vec::new();
    let word_re = re!(r"[A-Za-z]+");
    let mut repaired = String::with_capacity(text.len());
    let mut last = 0usize;
    for m in word_re.find_iter(&text) {
        repaired.push_str(&text[last..m.start()]);
        let word = m.as_str();
        if let Some(fixed) = repair_word(&word.to_ascii_lowercase()) {
            corrections.push((word.to_string(), fixed.clone()));
            repaired.push_str(&fixed);
        } else {
            repaired.push_str(word);
        }
        last = m.end();
    }
    repaired.push_str(&text[last..]);

    PreparedInput {
        text: repaired,
        truncated,
        corrections,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repairs_common_typos_and_preserves_short_words() {
        assert_eq!(repair_word("normalise").as_deref(), None);
        assert_eq!(repair_word("normalzie").as_deref(), Some("normalize"));
        assert_eq!(repair_word("postgrs").as_deref(), Some("postgres"));
        assert_eq!(repair_word("short"), None);
    }

    #[test]
    fn prepares_unicode_punctuation_and_truncation() {
        let p = prepare_input(Some("  Norm\u{00e1}lize\u{200b} \u{2014} don\u{2019}t skip  "));
        assert_eq!(p.text, "Normalize - don't skip");
        assert!(!p.truncated);

        let long = "normalize ".repeat(60);
        let p2 = prepare_input(Some(&long));
        assert!(p2.truncated);
        assert!(p2.text.len() <= MAX_INPUT_CHARS);
    }
}
