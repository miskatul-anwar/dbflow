//! Anchor catalog for natural-language workflow resolution, keyed by canonical operation name.

use indexmap::IndexMap;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

pub struct AnchorSpec {
    pub operation: &'static str,
    pub aliases: &'static [&'static str],
    pub phrases: &'static [&'static str],
}

pub const ANCHORS: &[AnchorSpec] = &[
    AnchorSpec {
        operation: "Data Loader",
        aliases: &[
            r"\b(load|loader|import|ingest|read|open|upload)\b",
            r"\b(csv|excel|xlsx?|ods|spreadsheets?)\b",
        ],
        phrases: &[
            "load the CSV file",
            "load the Excel workbook",
            "import my data file",
            "read the uploaded table",
            "open the spreadsheet export",
            "start by loading the data",
        ],
    },
    AnchorSpec {
        operation: "Data Cleaner",
        aliases: &[
            r"\bclean(s|ed|er|ing|se|sing|up)?\b",
            r"\bdedup(e|licate)?\b",
            r"\bsanit[iy]",
            r"\bremove (the )?(nulls?|blanks?|duplicates?)\b",
        ],
        phrases: &[
            "clean the data",
            "remove duplicate rows and blanks",
            "tidy up the table",
            "fix messy values",
            "strip nulls and bad formatting",
        ],
    },
    AnchorSpec {
        operation: "Atomicity Checker",
        aliases: &[
            r"\batomic\w*",
            r"\bmulti[- ]?valued\b",
            r"\bsingle[- ]valued?\b",
            r"\bscalar\b",
        ],
        phrases: &[
            "check that every cell holds one value",
            "find columns with several values in one cell",
            "validate atomic values",
            "detect comma separated lists inside cells",
            "make sure values are not lists",
        ],
    },
    AnchorSpec {
        operation: "Data Type Profiler",
        aliases: &[r"\bprofil\w*", r"\b(data|column) ?types?\b", r"\binfer (the )?types?\b"],
        phrases: &[
            "profile the data types",
            "detect the type of each column",
            "infer column datatypes",
            "what type is each field",
            "analyse column formats",
        ],
    },
    AnchorSpec {
        operation: "Column Classifier",
        aliases: &[
            r"\bcolumn classif\w*",
            r"\bner\b",
            r"\bclassif\w*",
            r"\bentity (type|types|recognition|recognizer|recogniser)\b",
            r"\bsemantic (type|types|tag|tags)\b",
            r"\bclassify entities\b",
        ],
        phrases: &[
            "classify the entities in the columns",
            "tag columns as person, place or date",
            "find out what each column means",
            "semantic classification of columns",
            "what kind of data is each column",
        ],
    },
    AnchorSpec {
        operation: "1NF",
        aliases: &[
            r"\b1 ?nf\b",
            r"\bfirst normal form\b",
            r"\bnormal form (1|one)\b",
            r"\bnf ?1\b",
        ],
        phrases: &[
            "convert it to 1NF",
            "make the table first normal form",
            "split multi-valued columns into atomic values",
            "bring the data to first normal form",
            "move repeating groups into a child table",
        ],
    },
    AnchorSpec {
        operation: "FD Miner",
        aliases: &[
            r"\bfds?\b",
            r"\bfunctional dependenc\w*",
            r"\bmine (the )?dependenc\w*",
            r"\bdependenc(y|ies) (mining|discovery)\b",
        ],
        phrases: &[
            "find functional dependencies",
            "mine the dependencies between columns",
            "which columns determine other columns",
            "discover FDs",
            "detect determinants",
        ],
    },
    AnchorSpec {
        operation: "Key Discovery",
        aliases: &[
            r"\b(candidate|primary|composite|super)[- ]?keys?\b",
            r"\bkey (discovery|finder|detection)\b",
            r"\bfind (the )?keys?\b",
            r"\bkeys\b",
        ],
        phrases: &[
            "find the candidate keys",
            "discover the primary key",
            "which column identifies each row",
            "detect unique identifiers",
            "work out the keys of the table",
        ],
    },
    AnchorSpec {
        operation: "Relation Detector",
        aliases: &[
            r"\brelation detect\w*",
            r"\bforeign[- ]?keys?\b",
            r"\bfks?\b",
            r"\bdetect (the )?relationships?\b",
            r"\blink (the )?tables\b",
            r"\bjoin (the )?tables\b",
        ],
        phrases: &[
            "detect relationships between tables",
            "find foreign keys across files",
            "which tables are linked",
            "connect the tables together",
            "discover cross-table references",
        ],
    },
    AnchorSpec {
        operation: "Cardinality Analyzer",
        aliases: &[
            r"\bcardinalit\w*",
            r"\bone[- ]to[- ](one|many)\b",
            r"\bmany[- ]to[- ]many\b",
            r"\b1:n\b",
            r"\bm:n\b",
        ],
        phrases: &[
            "analyse the cardinality of relationships",
            "is it one to many or many to many",
            "work out relationship multiplicities",
            "check how rows relate",
            "count how many rows match",
        ],
    },
    AnchorSpec {
        operation: "2NF",
        aliases: &[
            r"\b2 ?nf\b",
            r"\bsecond normal form\b",
            r"\bnormal form (2|two)\b",
            r"\bpartial dependenc\w*",
        ],
        phrases: &[
            "convert it to 2NF",
            "bring the table to second normal form",
            "remove partial dependencies",
            "eliminate partial key dependencies",
            "make it second normal form",
        ],
    },
    AnchorSpec {
        operation: "3NF",
        aliases: &[
            r"\b3 ?nf\b",
            r"\bthird normal form\b",
            r"\bnormal form (3|three)\b",
            r"\btransitive dependenc\w*",
        ],
        phrases: &[
            "give me 3NF",
            "convert the table to third normal form",
            "remove transitive dependencies",
            "normalize to 3NF",
            "decompose into third normal form",
        ],
    },
    AnchorSpec {
        operation: "BCNF",
        aliases: &[r"\bbcnf\b", r"\bboyce[- ]?codd\b"],
        phrases: &[
            "normalize to BCNF",
            "convert it to Boyce-Codd normal form",
            "make every determinant a key",
            "decompose into BCNF",
            "strongest normal form",
        ],
    },
    AnchorSpec {
        operation: "4NF",
        aliases: &[
            r"\b4 ?nf\b",
            r"\bfourth normal form\b",
            r"\bnormal form (4|four)\b",
            r"\bmulti[- ]?valued dependenc\w*",
            r"\bmvds?\b",
        ],
        phrases: &[
            "normalize to 4NF",
            "convert it to fourth normal form",
            "remove multivalued dependencies",
            "split independent multivalued facts",
            "decompose into 4NF",
        ],
    },
    AnchorSpec {
        operation: "Lossless Check",
        aliases: &[
            r"\bloss[- ]?less\b",
            r"\blossy\b",
            r"\bno (data )?loss\b",
            r"\bjoin back\b",
        ],
        phrases: &[
            "check the decomposition is lossless",
            "verify nothing is lost when joining back",
            "is the join lossless",
            "make sure the split does not lose data",
            "test lossless join property",
        ],
    },
    AnchorSpec {
        operation: "Dependency Preservation",
        aliases: &[r"\bpreserv\w*", r"\bdependency preservation\b"],
        phrases: &[
            "check dependency preservation",
            "are all the dependencies preserved",
            "verify no functional dependency is lost",
            "test whether FDs survive the split",
            "confirm dependencies are kept",
        ],
    },
    AnchorSpec {
        operation: "ERD Generator",
        aliases: &[
            r"\berds?\b",
            r"\ber[- ]?diagram\w*",
            r"\bentity[- ]relationship\b",
            r"\bdiagram\b",
            r"\bmermaid\b",
        ],
        phrases: &[
            "draw the ER diagram",
            "generate an entity relationship diagram",
            "show me the schema as a diagram",
            "create the ERD",
            "visualise the tables and links",
        ],
    },
    AnchorSpec {
        operation: "Relation Generator",
        aliases: &[
            r"\brelation (generator|schemas?)\b",
            r"\bgenerate (the )?relations?\b",
            r"\brelational schemas?\b",
        ],
        phrases: &[
            "generate the relation schemas",
            "write out the relations",
            "list the resulting tables and attributes",
            "produce the relational schema",
            "show the final relations",
        ],
    },
    AnchorSpec {
        operation: "SQL Generator",
        aliases: &[
            r"\bsql\b",
            r"\bddl\b",
            r"\bcreate tables?\b",
            r"\bpostgres(ql)?\b",
            r"\bmysql\b",
            r"\bsqlite\b",
        ],
        phrases: &[
            "generate the SQL",
            "write CREATE TABLE statements",
            "give me the DDL script",
            "produce database creation code",
            "export SQL for the schema",
        ],
    },
    AnchorSpec {
        operation: "Report Generator",
        aliases: &[
            r"\breports?\b",
            r"\bsummary\b",
            r"\bsummari[sz]e\b",
            r"\bdocumentation\b",
        ],
        phrases: &[
            "full report",
            "write a summary report of the analysis",
            "generate the normalization report",
            "document everything that was found",
            "give me a complete write-up",
        ],
    },
];

pub const WEAK_ALIAS_SPECS: &[(&str, &str)] = &[("3NF", r"\bnormali[sz]\w*|\bdenormali[sz]\w*|\bnormal form\b")];

pub const NEGATION_PATTERN: &str =
    r"\b(don'?t|do not|dont|without|skip|exclude|except|excluding|no need( to| for)?|never|not)\b";
pub const RUN_WORDS_PATTERN: &str = r"\b(run|execute|go ahead|start it|and run|then run)\b";
pub const TRAILING_NEGATION_PATTERN: &str =
    r"\b(is(n'?t| not)|are(n'?t| not)|not) (needed|required|necessary|wanted)\b|\bunnecessary\b|\bno thanks\b";

pub const ALL_STEPS_PATTERNS: &[&str] = &[
    r"\b(all|every)( of)?( the| your| its| these)?( available| single)? ?(steps?|operations?|options?|stages?|nodes?|tools?|modules?|features?|analys[ei]s|checks?)\b",
    r"\b(run|execute|apply|use|include|enable|add|do) each( and every)?( of)?( the)? ?(steps?|operations?|options?|stages?|nodes?|tools?)\b",
    r"\b(full|whole|entire|complete)( normali[sz]ation| analysis| end[- ]to[- ]end)? ?(pipeline|workflow|flow|process|analysis|run)\b",
    r"\bend[- ]to[- ]end\b",
    r"\b(run|do|apply|execute|include|use|enable|add|give me|show me|with|try) (everything|it all|all of it|the works)\b",
    r"^(please |pls )?(everything|it all|all of it|the works|all)[.!]*$",
];

pub struct CompiledAnchor {
    pub operation: &'static str,
    pub aliases: Vec<Regex>,
}

pub fn compiled_anchors() -> &'static [CompiledAnchor] {
    static CACHE: OnceLock<Vec<CompiledAnchor>> = OnceLock::new();
    CACHE.get_or_init(|| {
        ANCHORS
            .iter()
            .map(|spec| CompiledAnchor {
                operation: spec.operation,
                aliases: spec
                    .aliases
                    .iter()
                    .map(|p| Regex::new(&format!("(?i){p}")).expect("valid anchor regex"))
                    .collect(),
            })
            .collect()
    })
}

pub fn compiled_weak_aliases() -> &'static [(&'static str, Regex)] {
    static CACHE: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    CACHE.get_or_init(|| {
        WEAK_ALIAS_SPECS
            .iter()
            .map(|(op, p)| (*op, Regex::new(&format!("(?i){p}")).expect("valid weak regex")))
            .collect()
    })
}

pub fn compiled_all_steps() -> &'static [Regex] {
    static CACHE: OnceLock<Vec<Regex>> = OnceLock::new();
    CACHE.get_or_init(|| {
        ALL_STEPS_PATTERNS
            .iter()
            .map(|p| Regex::new(&format!("(?i){p}")).expect("valid all-steps regex"))
            .collect()
    })
}

pub fn negation_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(&format!("(?i){NEGATION_PATTERN}")).expect("valid negation regex"))
}

pub fn run_words_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(&format!("(?i){RUN_WORDS_PATTERN}")).expect("valid run words regex"))
}

pub fn trailing_negation_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(TRAILING_NEGATION_PATTERN).expect("valid trailing negation regex"))
}

/// 32-bit FNV-1a hash over UTF-16 code units, matching JavaScript's `anchorsHash()`.
pub fn fnv1a_32_js(text: &str) -> u32 {
    let mut h: u32 = 2_166_136_261;
    for cu in text.encode_utf16() {
        h = (h ^ u32::from(cu)).wrapping_mul(16_777_619);
    }
    h
}

pub fn anchors_hash() -> String {
    let entries: Vec<(&str, &[&str])> = ANCHORS.iter().map(|a| (a.operation, a.phrases)).collect();
    let json = serde_json::to_string(&entries).expect("serializable anchors");
    format!("{:x}", fnv1a_32_js(&json))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct AnchorDto {
    pub aliases: Vec<String>,
    pub phrases: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct WeakAliasDto {
    pub operation: String,
    pub pattern: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnchorsCatalog {
    pub anchors: IndexMap<String, AnchorDto>,
    pub weak_aliases: Vec<WeakAliasDto>,
    pub negation: String,
    pub run_words: String,
    pub trailing_negation: String,
    pub all_steps_patterns: Vec<String>,
    pub hash: String,
}

pub fn anchors_catalog() -> AnchorsCatalog {
    let anchors = ANCHORS
        .iter()
        .map(|a| {
            (
                a.operation.to_string(),
                AnchorDto {
                    aliases: a.aliases.iter().map(|s| (*s).to_string()).collect(),
                    phrases: a.phrases.iter().map(|s| (*s).to_string()).collect(),
                },
            )
        })
        .collect();
    let weak_aliases = WEAK_ALIAS_SPECS
        .iter()
        .map(|(op, pat)| WeakAliasDto {
            operation: (*op).to_string(),
            pattern: (*pat).to_string(),
        })
        .collect();
    AnchorsCatalog {
        anchors,
        weak_aliases,
        negation: NEGATION_PATTERN.to_string(),
        run_words: RUN_WORDS_PATTERN.to_string(),
        trailing_negation: TRAILING_NEGATION_PATTERN.to_string(),
        all_steps_patterns: ALL_STEPS_PATTERNS.iter().map(|s| (*s).to_string()).collect(),
        hash: anchors_hash(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workflow::operations::all_operation_names;

    #[test]
    fn anchors_match_operations_catalog_one_to_one() {
        let ops = all_operation_names();
        let anchor_ops: Vec<String> = ANCHORS.iter().map(|a| a.operation.to_string()).collect();
        assert_eq!(anchor_ops, ops);
        assert_eq!(compiled_anchors().len(), ops.len());
        assert_eq!(compiled_weak_aliases().len(), WEAK_ALIAS_SPECS.len());
        assert_eq!(compiled_all_steps().len(), ALL_STEPS_PATTERNS.len());
        let _ = (negation_re(), run_words_re(), trailing_negation_re());
        assert!(!anchors_hash().is_empty());
    }
}
