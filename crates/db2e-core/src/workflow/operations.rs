//! Canonical registry of all DB2E pipeline operations, phases, dependencies, legacy aliases,
//! terminal nodes, and mobile pipeline goals.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "UPPERCASE"))]
#[serde(rename_all = "UPPERCASE")]
pub enum Phase {
    Prep,
    Analyze,
    Normal,
    Output,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Phase::Prep => "PREP",
            Phase::Analyze => "ANALYZE",
            Phase::Normal => "NORMAL",
            Phase::Output => "OUTPUT",
        }
    }

    pub fn index(self) -> usize {
        match self {
            Phase::Prep => 0,
            Phase::Analyze => 1,
            Phase::Normal => 2,
            Phase::Output => 3,
        }
    }
}

pub struct StaticOperation {
    pub name: &'static str,
    pub phase: Phase,
    pub id: &'static str,
    pub order: u32,
    pub dependencies: &'static [&'static str],
    pub description: &'static str,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct OperationDefinition {
    pub phase: Phase,
    pub id: String,
    pub order: u32,
    pub dependencies: Vec<String>,
    pub description: String,
}

pub const OPERATIONS: &[StaticOperation] = &[
    StaticOperation {
        name: "Data Loader",
        phase: Phase::Prep,
        id: "csv-loader",
        order: 1,
        dependencies: &[],
        description: "Loads CSV, Excel and ODS files",
    },
    StaticOperation {
        name: "Data Cleaner",
        phase: Phase::Prep,
        id: "data-cleaner",
        order: 2,
        dependencies: &["Data Loader"],
        description: "Strips nulls and cleans formatting",
    },
    StaticOperation {
        name: "Atomicity Checker",
        phase: Phase::Prep,
        id: "atomicity-checker",
        order: 3,
        dependencies: &["Data Cleaner"],
        description: "Validates scalar values",
    },
    StaticOperation {
        name: "Data Type Profiler",
        phase: Phase::Prep,
        id: "data-profiler",
        order: 4,
        dependencies: &["Atomicity Checker"],
        description: "Infers column datatypes",
    },
    StaticOperation {
        name: "Column Classifier",
        phase: Phase::Prep,
        id: "column-classifier",
        order: 5,
        dependencies: &["Data Type Profiler"],
        description: "Classifies column meaning",
    },
    StaticOperation {
        name: "1NF",
        phase: Phase::Normal,
        id: "1nf",
        order: 6,
        dependencies: &["Data Type Profiler"],
        description: "Enforces First Normal Form",
    },
    StaticOperation {
        name: "FD Miner",
        phase: Phase::Analyze,
        id: "fd-miner",
        order: 7,
        dependencies: &["1NF"],
        description: "Mines functional dependencies",
    },
    StaticOperation {
        name: "Key Discovery",
        phase: Phase::Analyze,
        id: "key-discovery",
        order: 8,
        dependencies: &["FD Miner"],
        description: "Finds primary and candidate keys",
    },
    StaticOperation {
        name: "Relation Detector",
        phase: Phase::Analyze,
        id: "relation-detector",
        order: 9,
        dependencies: &["Key Discovery"],
        description: "Detects foreign key links",
    },
    StaticOperation {
        name: "Cardinality Analyzer",
        phase: Phase::Analyze,
        id: "cardinality-analyzer",
        order: 10,
        dependencies: &["Key Discovery"],
        description: "Calculates relationship cardinality",
    },
    StaticOperation {
        name: "2NF",
        phase: Phase::Normal,
        id: "2nf",
        order: 11,
        dependencies: &["1NF", "FD Miner"],
        description: "Enforces Second Normal Form",
    },
    StaticOperation {
        name: "3NF",
        phase: Phase::Normal,
        id: "3nf",
        order: 12,
        dependencies: &["2NF"],
        description: "Enforces Third Normal Form",
    },
    StaticOperation {
        name: "BCNF",
        phase: Phase::Normal,
        id: "bcnf",
        order: 13,
        dependencies: &["3NF"],
        description: "Enforces Boyce-Codd Normal Form",
    },
    StaticOperation {
        name: "4NF",
        phase: Phase::Normal,
        id: "4nf",
        order: 14,
        dependencies: &["BCNF"],
        description: "Splits multivalued dependencies (4NF)",
    },
    StaticOperation {
        name: "Lossless Check",
        phase: Phase::Normal,
        id: "lossless-check",
        order: 15,
        dependencies: &["2NF"],
        description: "Validates lossless join",
    },
    StaticOperation {
        name: "Dependency Preservation",
        phase: Phase::Normal,
        id: "dependency-preservation",
        order: 16,
        dependencies: &["2NF", "FD Miner"],
        description: "Verifies dependency preservation",
    },
    StaticOperation {
        name: "ERD Generator",
        phase: Phase::Output,
        id: "erd-generator",
        order: 17,
        dependencies: &["Key Discovery"],
        description: "Generates ER diagrams",
    },
    StaticOperation {
        name: "Relation Generator",
        phase: Phase::Output,
        id: "relation-generator",
        order: 18,
        dependencies: &["3NF"],
        description: "Builds relation schemas",
    },
    StaticOperation {
        name: "SQL Generator",
        phase: Phase::Output,
        id: "sql-generator",
        order: 19,
        dependencies: &["Relation Generator"],
        description: "Generates SQL DDL",
    },
    StaticOperation {
        name: "Report Generator",
        phase: Phase::Output,
        id: "report-generator",
        order: 20,
        dependencies: &["Lossless Check", "Dependency Preservation"],
        description: "Generates summary report",
    },
];

pub const LEGACY_OPERATION_NAMES: &[(&str, &str)] = &[
    ("NER Classifier", "Column Classifier"),
    ("CSV Data Loader", "Data Loader"),
];

pub const TERMINAL_OPERATIONS: &[&str] = &["Report Generator"];
pub const NORMALIZATION_NODES: &[&str] = &["1NF", "2NF", "3NF", "BCNF", "4NF"];

pub fn get_operation(name: &str) -> Option<&'static StaticOperation> {
    OPERATIONS.iter().find(|op| op.name == name)
}

pub fn all_operation_names() -> Vec<String> {
    OPERATIONS.iter().map(|op| op.name.to_string()).collect()
}

pub fn canonical_operation_name(name: &str) -> &str {
    LEGACY_OPERATION_NAMES
        .iter()
        .find(|(old, _)| *old == name)
        .map(|(_, new)| *new)
        .unwrap_or(name)
}

pub fn is_terminal_operation(name: &str) -> bool {
    TERMINAL_OPERATIONS.contains(&name)
}

pub fn is_normalization_node(name: &str) -> bool {
    NORMALIZATION_NODES.contains(&name)
}

pub fn operations_map() -> IndexMap<String, OperationDefinition> {
    OPERATIONS
        .iter()
        .map(|op| {
            (
                op.name.to_string(),
                OperationDefinition {
                    phase: op.phase,
                    id: op.id.to_string(),
                    order: op.order,
                    dependencies: op.dependencies.iter().map(|d| (*d).to_string()).collect(),
                    description: op.description.to_string(),
                },
            )
        })
        .collect()
}

pub fn legacy_names_map() -> IndexMap<String, String> {
    LEGACY_OPERATION_NAMES
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct MobileGoal {
    pub id: String,
    pub title: String,
    pub blurb: String,
    pub targets: Vec<String>,
}

pub fn mobile_goals() -> Vec<MobileGoal> {
    vec![
        MobileGoal {
            id: "3nf".into(),
            title: "3NF schema".into(),
            blurb: "Normalized tables, checks, diagram, SQL, report".into(),
            targets: vec![
                "3NF".into(),
                "Relation Detector".into(),
                "Lossless Check".into(),
                "Dependency Preservation".into(),
                "ERD Generator".into(),
                "SQL Generator".into(),
                "Report Generator".into(),
            ],
        },
        MobileGoal {
            id: "bcnf".into(),
            title: "BCNF schema".into(),
            blurb: "Stricter than 3NF; may lose dependencies".into(),
            targets: vec![
                "BCNF".into(),
                "Relation Detector".into(),
                "Lossless Check".into(),
                "Dependency Preservation".into(),
                "ERD Generator".into(),
                "SQL Generator".into(),
                "Report Generator".into(),
            ],
        },
        MobileGoal {
            id: "4nf".into(),
            title: "4NF schema".into(),
            blurb: "BCNF, then splits multivalued dependencies".into(),
            targets: vec![
                "4NF".into(),
                "Relation Detector".into(),
                "Lossless Check".into(),
                "Dependency Preservation".into(),
                "ERD Generator".into(),
                "SQL Generator".into(),
                "Report Generator".into(),
            ],
        },
        MobileGoal {
            id: "keys".into(),
            title: "Keys and foreign keys".into(),
            blurb: "Dependencies, keys, links between files, diagram".into(),
            targets: vec![
                "Key Discovery".into(),
                "Relation Detector".into(),
                "Cardinality Analyzer".into(),
                "ERD Generator".into(),
            ],
        },
        MobileGoal {
            id: "profile".into(),
            title: "Clean and profile".into(),
            blurb: "Cleaning, types and column meaning only".into(),
            targets: vec!["Column Classifier".into()],
        },
        MobileGoal {
            id: "all".into(),
            title: "All steps".into(),
            blurb: "Every operation".into(),
            targets: all_operation_names(),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operations_have_unique_increasing_orders_and_valid_dependencies() {
        for (i, op) in OPERATIONS.iter().enumerate() {
            assert_eq!(op.order as usize, i + 1, "order mismatch for {}", op.name);
            for dep in op.dependencies {
                let d = get_operation(dep).expect("dependency must exist");
                assert!(d.order < op.order, "dep {} must precede {}", dep, op.name);
            }
        }
    }

    #[test]
    fn canonical_renames_legacy_names() {
        assert_eq!(canonical_operation_name("NER Classifier"), "Column Classifier");
        assert_eq!(canonical_operation_name("CSV Data Loader"), "Data Loader");
        assert_eq!(canonical_operation_name("3NF"), "3NF");
    }
}
