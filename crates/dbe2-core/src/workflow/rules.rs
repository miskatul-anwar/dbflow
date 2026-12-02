//! Edge connection rules and full workflow sequence validation.

use crate::workflow::operations::{
    get_operation, is_normalization_node, is_terminal_operation, Phase, NORMALIZATION_NODES,
};
use crate::workflow::topology::{
    is_start_node, node_data_order, node_data_phase, node_label, node_label_or_id, topological_sort_workflow,
    WorkflowEdge, WorkflowNode, START_NODE_ID,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct EdgeValidationResult {
    pub is_valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub warning: Option<String>,
}

impl EdgeValidationResult {
    fn ok() -> Self {
        Self {
            is_valid: true,
            error: None,
            warning: None,
        }
    }

    fn err(msg: impl Into<String>) -> Self {
        Self {
            is_valid: false,
            error: Some(msg.into()),
            warning: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct ValidationResult {
    pub is_valid: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

impl Default for ValidationResult {
    fn default() -> Self {
        Self {
            is_valid: true,
            errors: vec![],
            warnings: vec![],
        }
    }
}

/// Validates whether a candidate edge `(source -> target)` satisfies all DBE₂ pipeline rules.
pub fn validate_edge_connection(
    source: Option<&str>,
    target: Option<&str>,
    connection_id: Option<&str>,
    nodes: &[WorkflowNode],
    existing_edges: &[WorkflowEdge],
) -> EdgeValidationResult {
    let (Some(source), Some(target)) = (source.filter(|s| !s.is_empty()), target.filter(|t| !t.is_empty())) else {
        return EdgeValidationResult::err("Connection must specify both a source and a target.");
    };

    if source == target {
        return EdgeValidationResult::err("Cannot connect a node to itself.");
    }

    let node_map: HashMap<&str, &WorkflowNode> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let (Some(&source_node), Some(&target_node)) = (node_map.get(source), node_map.get(target)) else {
        return EdgeValidationResult::err("Source or target node does not exist in the workflow.");
    };

    let source_label = node_label_or_id(source_node);
    let target_label = node_label_or_id(target_node);
    let is_source_start = source == START_NODE_ID || source_label.eq_ignore_ascii_case("start");
    let is_target_start = target == START_NODE_ID || target_label.eq_ignore_ascii_case("start");

    // 4. Start node rules
    if is_target_start {
        return EdgeValidationResult::err(
            "The Start node cannot have incoming connections. It is the initial data source.",
        );
    }

    if is_source_start {
        let target_config = get_operation(&target_label);
        let target_phase = target_config
            .map(|c| c.phase.as_str().to_string())
            .unwrap_or_else(|| node_data_phase(target_node));
        if !target_phase.is_empty() && target_phase != "PREP" {
            return EdgeValidationResult::err(format!(
                "Start node can only connect to Data Preparation operations (e.g. 'Data Loader'), not directly to '{target_label}' ({target_phase})."
            ));
        }
    }

    if target_label == "Data Loader" && !is_source_start {
        return EdgeValidationResult::err(
            "'Data Loader' is the entry point for dataset ingestion and can only receive incoming connections from the Start node.",
        );
    }

    // 5. Terminal node rules
    if is_terminal_operation(&source_label) {
        return EdgeValidationResult::err(format!(
            "'{source_label}' is a terminal output operation and cannot have outgoing connections."
        ));
    }

    // 6. Duplicate edge check
    let duplicate = existing_edges.iter().any(|e| {
        e.source == source
            && e.target == target
            && match (connection_id.filter(|s| !s.is_empty()), e.id.as_deref()) {
                (Some(cid), Some(eid)) => eid != cid,
                _ => true,
            }
    });
    if duplicate {
        return EdgeValidationResult::err(format!(
            "A connection already exists from '{source_label}' to '{target_label}'."
        ));
    }

    // 7. Pipeline ordering & forward dataflow rule
    if !is_source_start && !is_target_start {
        let source_config = get_operation(&source_label);
        let target_config = get_operation(&target_label);

        let source_order = source_config
            .map(|c| f64::from(c.order))
            .or_else(|| node_data_order(source_node))
            .unwrap_or(0.0);
        let target_order = target_config
            .map(|c| f64::from(c.order))
            .or_else(|| node_data_order(target_node))
            .unwrap_or(0.0);

        if source_order > 0.0 && target_order > 0.0 && source_order >= target_order {
            if is_normalization_node(&source_label) && is_normalization_node(&target_label) {
                return EdgeValidationResult::err(format!(
                    "Normalization forms must proceed in forward order: 1NF → 2NF → 3NF → BCNF → 4NF (cannot connect '{source_label}' backwards to '{target_label}')."
                ));
            }
            return EdgeValidationResult::err(format!(
                "Pipeline connections must flow forward: cannot connect '{source_label}' (step {}) backwards to '{target_label}' (step {}).",
                format_step(source_order),
                format_step(target_order),
            ));
        }

        let source_phase = source_config
            .map(|c| c.phase.as_str().to_string())
            .unwrap_or_else(|| node_data_phase(source_node));
        let target_phase = target_config
            .map(|c| c.phase.as_str().to_string())
            .unwrap_or_else(|| node_data_phase(target_node));
        if source_phase == "OUTPUT" && target_phase != "OUTPUT" {
            return EdgeValidationResult::err(format!(
                "Output phase operations cannot connect back into {target_phase} stage '{target_label}'."
            ));
        }
    }

    // 8. Specific prerequisite / direct-input rules
    if target_label == "SQL Generator"
        && !matches!(source_label.as_str(), "Relation Generator" | "3NF" | "BCNF" | "4NF")
    {
        return EdgeValidationResult::err(
            "'SQL Generator' must receive input from 'Relation Generator', '4NF', 'BCNF', or '3NF'.",
        );
    }

    if target_label == "3NF" && source_label != "2NF" {
        return EdgeValidationResult::err("'3NF' requires direct input from '2NF'.");
    }

    if target_label == "BCNF" && source_label != "3NF" {
        return EdgeValidationResult::err("'BCNF' requires direct input from '3NF'.");
    }

    if target_label == "4NF" && source_label != "BCNF" {
        return EdgeValidationResult::err("'4NF' requires direct input from 'BCNF'.");
    }

    // 9. Acyclicity (DAG rule)
    let temp_id = format!("temp-{source}-{target}");
    let mut test_edges: Vec<WorkflowEdge> = existing_edges
        .iter()
        .filter(|e| e.id.as_deref() != Some(temp_id.as_str()))
        .cloned()
        .collect();
    test_edges.push(WorkflowEdge {
        id: Some(temp_id),
        source: source.to_string(),
        target: target.to_string(),
        extra: Default::default(),
    });
    let topo = topological_sort_workflow(nodes, &test_edges, START_NODE_ID, true);
    if topo.has_cycle {
        let cycle_nodes = if !topo.cycle_node_labels.is_empty() {
            topo.cycle_node_labels.join(" ↔ ")
        } else {
            format!("{source_label} ↔ {target_label}")
        };
        return EdgeValidationResult::err(format!(
            "Cannot connect: this connection creates a cyclic dependency ({cycle_nodes}). Workflows must be directed acyclic graphs (DAGs)."
        ));
    }

    EdgeValidationResult::ok()
}

fn format_step(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// Validates a full workflow graph (explicit edges or implied chain when `edges` is `None`).
pub fn validate_sequence(nodes: &[WorkflowNode], edges: Option<&[WorkflowEdge]>) -> ValidationResult {
    let mut result = ValidationResult::default();
    let has_edges = edges.is_some_and(|e| !e.is_empty());

    if nodes.is_empty() {
        if !has_edges {
            return result;
        }
    } else if nodes.len() == 1 && is_start_node(&nodes[0]) && !has_edges {
        return result;
    }

    // Duplicate node IDs
    let mut seen_ids: HashSet<&str> = HashSet::new();
    let mut dup_ids: Vec<&str> = Vec::new();
    for node in nodes {
        if !seen_ids.insert(node.id.as_str()) && !dup_ids.contains(&node.id.as_str()) {
            dup_ids.push(node.id.as_str());
        }
    }
    if !dup_ids.is_empty() {
        result.is_valid = false;
        for id in dup_ids {
            result.errors.push(format!("Duplicate node id in workflow: '{id}'"));
        }
        return result;
    }

    let start_node = nodes.iter().find(|n| is_start_node(n));
    let operation_nodes: Vec<&WorkflowNode> = match start_node {
        Some(start) => nodes.iter().filter(|n| !std::ptr::eq(*n, start)).collect(),
        None => nodes.iter().collect(),
    };

    let operation_labels: Vec<String>;
    let edges_to_validate: Vec<WorkflowEdge>;

    if let Some(explicit) = edges {
        let start_id = start_node.map(|n| n.id.as_str()).unwrap_or(START_NODE_ID);
        let topo = topological_sort_workflow(nodes, explicit, start_id, false);
        if topo.has_cycle {
            result.is_valid = false;
            result.errors.extend(topo.errors);
            return result;
        }
        if !topo.unreachable_node_labels.is_empty() {
            result.warnings.push(format!(
                "Operation(s) not connected to Start: {} (will not execute)",
                topo.unreachable_node_labels.join(", ")
            ));
        }
        if !operation_nodes.is_empty()
            && (topo.operation_labels.is_empty()
                || (start_node.is_none() && explicit.is_empty() && operation_nodes.len() > 1))
        {
            result.is_valid = false;
            result.errors.push("No operations are connected to Start".into());
        }
        operation_labels = topo.operation_labels;
        edges_to_validate = explicit.to_vec();
    } else {
        let mut chain_nodes: Vec<&WorkflowNode> = Vec::with_capacity(nodes.len());
        if let Some(s) = start_node {
            chain_nodes.push(s);
        }
        chain_nodes.extend(operation_nodes.iter().copied());
        operation_labels = operation_nodes.iter().map(|n| node_label(n)).collect();
        let mut implied = Vec::with_capacity(chain_nodes.len().saturating_sub(1));
        for i in 1..chain_nodes.len() {
            implied.push(WorkflowEdge {
                id: Some(format!("implied-{}-{}", chain_nodes[i - 1].id, chain_nodes[i].id)),
                source: chain_nodes[i - 1].id.clone(),
                target: chain_nodes[i].id.clone(),
                extra: Default::default(),
            });
        }
        edges_to_validate = implied;
    }

    // Enforce edge connection rules on every edge
    let mut seen_edges: Vec<WorkflowEdge> = Vec::with_capacity(edges_to_validate.len());
    for edge in &edges_to_validate {
        let edge_res = validate_edge_connection(
            Some(edge.source.as_str()),
            Some(edge.target.as_str()),
            None,
            nodes,
            &seen_edges,
        );
        if !edge_res.is_valid {
            if let Some(err) = edge_res.error {
                result.is_valid = false;
                if !result.errors.contains(&err) {
                    result.errors.push(err);
                }
            }
        }
        seen_edges.push(edge.clone());
    }

    validate_labels_into(&operation_labels, &mut result);
    result
}

/// Validates a flat list of operation names (for strict engine execution and CLI `--ops`).
pub fn validate_operation_list(ops: &[String]) -> ValidationResult {
    let mut result = ValidationResult::default();
    if ops.is_empty() {
        return result;
    }
    validate_labels_into(ops, &mut result);
    result
}

fn validate_labels_into(operation_labels: &[String], result: &mut ValidationResult) {
    let mut has_unknown = false;
    let mut configs = Vec::with_capacity(operation_labels.len());
    for label in operation_labels {
        match get_operation(label) {
            Some(cfg) => configs.push(cfg),
            None => {
                has_unknown = true;
                result.is_valid = false;
                result.errors.push(format!("Unknown operation: {label}"));
            }
        }
    }
    if has_unknown {
        return;
    }

    // Dependency order check
    for (i, current_op) in operation_labels.iter().enumerate() {
        let previous = &operation_labels[..i];
        for dep in configs[i].dependencies {
            if !previous.iter().any(|p| p == dep) {
                result.is_valid = false;
                result
                    .errors
                    .push(format!("{current_op} requires {dep} to be executed first"));
            }
        }
    }

    // Normalization form order
    let nf_indices: Vec<usize> = NORMALIZATION_NODES
        .iter()
        .filter_map(|nf| operation_labels.iter().position(|op| op == nf))
        .collect();
    for i in 1..nf_indices.len() {
        if nf_indices[i] < nf_indices[i - 1] {
            result.is_valid = false;
            result
                .errors
                .push("Normalization forms must be applied in order: 1NF → 2NF → 3NF → BCNF → 4NF".into());
            break;
        }
    }

    // Phase ordering warnings
    const PHASE_NAMES: [&str; 4] = ["PREP", "ANALYZE", "NORMAL", "OUTPUT"];
    let mut last_phase_idx: isize = -1;
    for cfg in &configs {
        let cur = cfg.phase.index() as isize;
        if cur < last_phase_idx {
            result.warnings.push(format!(
                "Phase ordering warning: {} operation after {} phase",
                cfg.phase.as_str(),
                PHASE_NAMES[last_phase_idx as usize]
            ));
        }
        if cur > last_phase_idx {
            last_phase_idx = cur;
        }
    }

    // Specific rules
    let pos = |name: &str| operation_labels.iter().position(|op| op == name);
    let has = |name: &str| operation_labels.iter().any(|op| op == name);

    if let (Some(fd), Some(nf1)) = (pos("FD Miner"), pos("1NF")) {
        if fd < nf1 {
            result.is_valid = false;
            result.errors.push("FD Miner must come after 1NF normalization".into());
        }
    }
    if has("2NF") && !has("1NF") {
        result.is_valid = false;
        result.errors.push("2NF requires 1NF to be applied first".into());
    }
    if has("3NF") && !has("2NF") {
        result.is_valid = false;
        result.errors.push("3NF requires 2NF to be applied first".into());
    }
    if has("BCNF") && !has("3NF") {
        result.is_valid = false;
        result.errors.push("BCNF requires 3NF to be applied first".into());
    }
    if has("4NF") && !has("BCNF") {
        result.is_valid = false;
        result.errors.push("4NF requires BCNF to be applied first".into());
    }
    if has("SQL Generator") && !has("Relation Generator") {
        result.is_valid = false;
        result.errors.push("SQL Generator requires Relation Generator".into());
    }
    if has("Report Generator") {
        let missing: Vec<&str> = ["Lossless Check", "Dependency Preservation"]
            .into_iter()
            .filter(|req| !has(req))
            .collect();
        if !missing.is_empty() {
            result
                .warnings
                .push(format!("Report Generator recommended after: {}", missing.join(", ")));
        }
    }

    let _ = Phase::Prep; // keep import clean
}
