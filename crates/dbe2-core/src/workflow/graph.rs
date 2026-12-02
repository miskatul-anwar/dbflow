//! Pure workflow graph state machine: canonical chain insertion, branching DAG preservation,
//! history-aware undo/redo with safe edge bridging, and v1/v2/v3 snapshot validation & loading.

use crate::workflow::operations::{canonical_operation_name, get_operation};
use crate::workflow::rules::{validate_edge_connection, validate_sequence};
use crate::workflow::topology::{
    is_start_node, node_data_order, node_label, Position, WorkflowEdge, WorkflowNode, START_NODE_ID,
};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const SNAPSHOT_FORMAT: &str = "dbe2-workflow";
pub const SNAPSHOT_VERSION: u32 = 3;
const NODE_SPACING: f64 = 270.0;
const ROW_SPACING: f64 = 130.0;
const COLUMNS: usize = 5;
const INITIAL_X: f64 = 100.0;
const INITIAL_Y: f64 = 120.0;
const OVERLAP_THRESHOLD: f64 = 40.0;
const MAX_SAFE_NEXT_ID: i64 = 9_007_199_254_739_991;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct GraphLog {
    pub level: String,
    pub message: String,
}

impl GraphLog {
    fn new(level: &str, message: impl Into<String>) -> Self {
        Self {
            level: level.to_string(),
            message: message.into(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphState {
    pub nodes: Vec<WorkflowNode>,
    pub edges: Vec<WorkflowEdge>,
    #[serde(default)]
    pub history: Vec<String>,
    #[serde(default)]
    pub redo_stack: Vec<WorkflowNode>,
    #[serde(default = "default_next_id")]
    pub next_id: i64,
}

fn default_next_id() -> i64 {
    1
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MutationResult {
    pub ok: bool,
    pub state: GraphState,
    pub logs: Vec<GraphLog>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchMutationResult {
    pub added: Vec<String>,
    pub state: GraphState,
    pub logs: Vec<GraphLog>,
}

/// Position of the n-th node (0 is Start): rows of COLUMNS, left to right, like lines of text.
pub fn node_position(n: usize) -> Position {
    Position {
        x: INITIAL_X + (n % COLUMNS) as f64 * NODE_SPACING,
        y: INITIAL_Y + (n / COLUMNS) as f64 * ROW_SPACING,
    }
}

pub fn create_start_node() -> WorkflowNode {
    let mut extra = IndexMap::new();
    extra.insert("type".into(), json!("startNode"));
    extra.insert("draggable".into(), json!(false));
    extra.insert("selectable".into(), json!(false));
    WorkflowNode {
        id: START_NODE_ID.to_string(),
        position: Some(node_position(0)),
        data: json!({ "label": "Start" }),
        extra,
    }
}

pub fn create_operation_node(id: String, label: &str, index: usize) -> WorkflowNode {
    let op = get_operation(label);
    let mut extra = IndexMap::new();
    extra.insert("type".into(), json!("tealNode"));
    WorkflowNode {
        id,
        position: Some(node_position(index + 1)),
        data: json!({
            "label": label,
            "phase": op.map(|o| o.phase.as_str()).unwrap_or("PREP"),
            "operationId": op.map(|o| o.id).unwrap_or(&label.to_lowercase()),
            "order": op.map(|o| o.order as usize).unwrap_or(index + 1),
        }),
        extra,
    }
}

pub fn build_edge(source: &WorkflowNode, target: &WorkflowNode) -> WorkflowEdge {
    let mut extra = IndexMap::new();
    extra.insert("sourceHandle".into(), json!("b"));
    extra.insert("targetHandle".into(), json!("t"));
    extra.insert(
        "markerEnd".into(),
        json!({ "type": "arrowclosed", "width": 14, "height": 14, "color": "#64748b" }),
    );
    extra.insert("type".into(), json!("flow"));
    WorkflowEdge {
        id: Some(format!("e{}-{}", source.id, target.id)),
        source: source.id.clone(),
        target: target.id.clone(),
        extra,
    }
}

pub fn build_chain_edges(nodes: &[WorkflowNode]) -> Vec<WorkflowEdge> {
    let start = nodes.iter().find(|n| is_start_node(n));
    let mut ordered: Vec<&WorkflowNode> = Vec::with_capacity(nodes.len());
    if let Some(s) = start {
        ordered.push(s);
        ordered.extend(nodes.iter().filter(|n| !std::ptr::eq(*n, s)));
    } else {
        ordered.extend(nodes.iter());
    }
    let mut edges = Vec::with_capacity(ordered.len().saturating_sub(1));
    for i in 1..ordered.len() {
        edges.push(build_edge(ordered[i - 1], ordered[i]));
    }
    edges
}

fn get_node_order(node: &WorkflowNode) -> f64 {
    if is_start_node(node) {
        return 0.0;
    }
    let label = node_label(node);
    get_operation(&label)
        .map(|op| f64::from(op.order))
        .or_else(|| node_data_order(node))
        .unwrap_or(f64::MAX)
}

fn is_linear_chain(nodes: &[WorkflowNode], edges: &[WorkflowEdge]) -> bool {
    if nodes.len() <= 1 {
        return edges.is_empty();
    }
    if edges.len() != nodes.len() - 1 {
        return false;
    }
    for i in 1..nodes.len() {
        let prev = &nodes[i - 1];
        let curr = &nodes[i];
        if !edges.iter().any(|e| e.source == prev.id && e.target == curr.id) {
            return false;
        }
    }
    true
}

fn layout_chain_nodes(nodes: &[WorkflowNode]) -> Vec<WorkflowNode> {
    let mut op_index = 0usize;
    nodes
        .iter()
        .map(|node| {
            if is_start_node(node) {
                return node.clone();
            }
            op_index += 1;
            let pos = node_position(op_index);
            if node.position.as_ref() == Some(&pos) {
                node.clone()
            } else {
                let mut copy = node.clone();
                copy.position = Some(pos);
                copy
            }
        })
        .collect()
}

fn is_position_occupied(pos: &Position, nodes: &[WorkflowNode]) -> bool {
    nodes.iter().any(|n| {
        n.position
            .as_ref()
            .is_some_and(|p| (p.x - pos.x).abs() < OVERLAP_THRESHOLD && (p.y - pos.y).abs() < OVERLAP_THRESHOLD)
    })
}

fn find_free_node_position(existing: &[WorkflowNode], preferred_index: usize) -> Position {
    for slot in preferred_index..(preferred_index + existing.len() + 10) {
        let candidate = node_position(slot);
        if !is_position_occupied(&candidate, existing) {
            return candidate;
        }
    }
    node_position(preferred_index + existing.len() + 10)
}

fn plan_node_insertion(
    current_nodes: &[WorkflowNode],
    current_edges: &[WorkflowEdge],
    new_node: WorkflowNode,
) -> (Vec<WorkflowNode>, Vec<WorkflowEdge>) {
    let start_node = current_nodes.iter().find(|n| is_start_node(n)).cloned();
    let op_nodes: Vec<WorkflowNode> = current_nodes.iter().filter(|n| !is_start_node(n)).cloned().collect();

    if is_linear_chain(current_nodes, current_edges) {
        let new_order = get_node_order(&new_node);
        let start_is_first = start_node
            .as_ref()
            .map(|s| current_nodes.first().is_some_and(|n| n.id == s.id))
            .unwrap_or(true);
        let already_sorted = start_is_first
            && op_nodes
                .windows(2)
                .all(|w| get_node_order(&w[0]) <= get_node_order(&w[1]));
        let appended_at_end = already_sorted
            && op_nodes
                .last()
                .map(|last| new_order >= get_node_order(last))
                .unwrap_or(true);

        if appended_at_end {
            let mut positioned = new_node;
            positioned.position = Some(find_free_node_position(current_nodes, op_nodes.len() + 1));
            let mut next_nodes = current_nodes.to_vec();
            let prev = next_nodes.last().cloned();
            next_nodes.push(positioned.clone());
            let mut next_edges: Vec<WorkflowEdge> = current_edges
                .iter()
                .filter(|e| e.target != positioned.id)
                .cloned()
                .collect();
            if let Some(last) = prev {
                next_edges.push(build_edge(&last, &positioned));
            }
            return (next_nodes, next_edges);
        }

        let mut sorted_ops = op_nodes;
        sorted_ops.push(new_node);
        sorted_ops.sort_by(|a, b| get_node_order(a).total_cmp(&get_node_order(b)));
        let mut combined = Vec::with_capacity(sorted_ops.len() + 1);
        if let Some(s) = start_node {
            combined.push(s);
        }
        combined.extend(sorted_ops);
        let next_nodes = layout_chain_nodes(&combined);
        let next_edges = build_chain_edges(&next_nodes);
        return (next_nodes, next_edges);
    }

    // Custom / branching graph: preserve existing positions and edges.
    let mut positioned = new_node;
    positioned.position = Some(find_free_node_position(current_nodes, op_nodes.len() + 1));
    let mut sorted_ops = op_nodes;
    sorted_ops.push(positioned.clone());
    sorted_ops.sort_by(|a, b| get_node_order(a).total_cmp(&get_node_order(b)));
    let mut next_nodes = Vec::with_capacity(sorted_ops.len() + 1);
    if let Some(s) = &start_node {
        next_nodes.push(s.clone());
    }
    next_nodes.extend(sorted_ops);

    let label = node_label(&positioned);
    let dep_labels = get_operation(&label).map(|o| o.dependencies).unwrap_or(&[]);
    let source_nodes: Vec<&WorkflowNode> = if dep_labels.is_empty() {
        start_node.iter().collect()
    } else {
        dep_labels
            .iter()
            .filter_map(|dep| {
                current_nodes
                    .iter()
                    .find(|n| !is_start_node(n) && node_label(n) == *dep)
            })
            .collect()
    };

    let mut next_edges: Vec<WorkflowEdge> = current_edges
        .iter()
        .filter(|e| e.target != positioned.id)
        .cloned()
        .collect();
    for src in source_nodes {
        next_edges.push(build_edge(src, &positioned));
    }
    (next_nodes, next_edges)
}

fn placed_labels(nodes: &[WorkflowNode]) -> Vec<String> {
    nodes.iter().filter(|n| !is_start_node(n)).map(node_label).collect()
}

pub fn try_add_operation(mut state: GraphState, label: &str) -> MutationResult {
    let mut logs = Vec::new();
    let Some(operation) = get_operation(label) else {
        logs.push(GraphLog::new("error", format!("Unknown operation: {label}")));
        return MutationResult { ok: false, state, logs };
    };

    let current_ops = placed_labels(&state.nodes);
    if current_ops.iter().any(|l| l == label) {
        logs.push(GraphLog::new(
            "warning",
            format!("'{label}' is already in the workflow"),
        ));
        return MutationResult { ok: false, state, logs };
    }

    let missing: Vec<&str> = operation
        .dependencies
        .iter()
        .copied()
        .filter(|dep| !current_ops.iter().any(|l| l == dep))
        .collect();
    if !missing.is_empty() {
        logs.push(GraphLog::new(
            "error",
            format!("Cannot add {label}. Missing dependencies: {}", missing.join(", ")),
        ));
        return MutationResult { ok: false, state, logs };
    }

    let existing_ids: HashSet<&str> = state.nodes.iter().map(|n| n.id.as_str()).collect();
    let mut candidate_num = if state.next_id > 0 && state.next_id < MAX_SAFE_NEXT_ID {
        state.next_id
    } else {
        1
    };
    while existing_ids.contains(candidate_num.to_string().as_str()) {
        candidate_num += 1;
    }
    let id = candidate_num.to_string();
    let candidate = create_operation_node(id.clone(), label, current_ops.len());
    let (next_nodes, next_edges) = plan_node_insertion(&state.nodes, &state.edges, candidate);

    let seq = validate_sequence(&next_nodes, Some(&next_edges));
    if !seq.is_valid {
        let first_err = seq.errors.first().cloned().unwrap_or_default();
        logs.push(GraphLog::new(
            "error",
            format!("Sequence validation failed: {first_err}"),
        ));
        return MutationResult { ok: false, state, logs };
    }
    for w in seq.warnings {
        logs.push(GraphLog::new("warning", w));
    }

    let next_ops = placed_labels(&next_nodes);
    state.next_id = candidate_num + 1;
    state.nodes = next_nodes;
    state.edges = next_edges;
    state.history.push(id);
    state.redo_stack.clear();

    logs.push(GraphLog::new(
        "info",
        format!("Added: {label} — {}", operation.description),
    ));
    logs.push(GraphLog::new("info", format!("Workflow: {}", next_ops.join(" → "))));
    MutationResult { ok: true, state, logs }
}

pub fn add_operations_batch(mut state: GraphState, labels: &[String]) -> BatchMutationResult {
    let mut logs = Vec::new();
    if labels.is_empty() {
        logs.push(GraphLog::new("warning", "No operations provided"));
        return BatchMutationResult {
            added: vec![],
            state,
            logs,
        };
    }
    let mut added = Vec::new();
    for label in labels {
        if get_operation(label).is_some() {
            let res = try_add_operation(state, label);
            state = res.state;
            logs.extend(res.logs);
            if res.ok {
                added.push(label.clone());
            }
        } else if !label.trim().is_empty() {
            logs.push(GraphLog::new("warning", format!("Skipping unknown operation: {label}")));
        }
    }
    BatchMutationResult { added, state, logs }
}

pub fn undo(mut state: GraphState) -> MutationResult {
    let mut logs = Vec::new();
    let op_nodes: Vec<WorkflowNode> = state.nodes.iter().filter(|n| !is_start_node(n)).cloned().collect();
    if op_nodes.is_empty() {
        logs.push(GraphLog::new("warning", "Cannot undo: already at initial state"));
        return MutationResult { ok: false, state, logs };
    }

    let has_semantic_dependent = |candidate: &WorkflowNode| -> bool {
        let candidate_label = node_label(candidate);
        op_nodes.iter().any(|n| {
            n.id != candidate.id
                && get_operation(&node_label(n))
                    .map(|op| op.dependencies.contains(&candidate_label.as_str()))
                    .unwrap_or(false)
        })
    };
    let has_outgoing_edge = |candidate: &WorkflowNode| -> bool { state.edges.iter().any(|e| e.source == candidate.id) };

    let mut removed: Option<WorkflowNode> = None;
    for candidate_id in state.history.iter().rev() {
        if let Some(candidate) = op_nodes.iter().find(|n| &n.id == candidate_id) {
            if !has_semantic_dependent(candidate) {
                removed = Some(candidate.clone());
                break;
            }
        }
    }

    if removed.is_none() {
        let mut ranked: Vec<(usize, f64, &WorkflowNode)> = op_nodes
            .iter()
            .enumerate()
            .map(|(i, n)| (i, get_node_order(n), n))
            .collect();
        ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| b.0.cmp(&a.0)));
        removed = ranked
            .iter()
            .find(|(_, _, n)| !has_semantic_dependent(n) && !has_outgoing_edge(n))
            .or_else(|| ranked.iter().find(|(_, _, n)| !has_semantic_dependent(n)))
            .or_else(|| ranked.first())
            .map(|(_, _, n)| (*n).clone());
    }

    let Some(removed) = removed else {
        return MutationResult { ok: false, state, logs };
    };

    state
        .history
        .retain(|id| id != &removed.id && op_nodes.iter().any(|n| &n.id == id));

    let was_linear = is_linear_chain(&state.nodes, &state.edges);
    let was_last = state.nodes.last().is_some_and(|n| n.id == removed.id);
    let remaining: Vec<WorkflowNode> = state.nodes.iter().filter(|n| n.id != removed.id).cloned().collect();
    let next_nodes = if was_linear && !was_last {
        layout_chain_nodes(&remaining)
    } else {
        remaining
    };

    let next_edges = if was_linear && !was_last {
        let candidate_edges = build_chain_edges(&next_nodes);
        let all_valid = candidate_edges.iter().enumerate().all(|(idx, edge)| {
            validate_edge_connection(
                Some(edge.source.as_str()),
                Some(edge.target.as_str()),
                None,
                &next_nodes,
                &candidate_edges[..idx],
            )
            .is_valid
        });
        if all_valid {
            candidate_edges
        } else {
            state
                .edges
                .iter()
                .filter(|e| e.source != removed.id && e.target != removed.id)
                .cloned()
                .collect()
        }
    } else {
        let incoming: Vec<String> = state
            .edges
            .iter()
            .filter(|e| e.target == removed.id)
            .map(|e| e.source.clone())
            .collect();
        let outgoing: Vec<String> = state
            .edges
            .iter()
            .filter(|e| e.source == removed.id)
            .map(|e| e.target.clone())
            .collect();
        let mut edges: Vec<WorkflowEdge> = state
            .edges
            .iter()
            .filter(|e| e.source != removed.id && e.target != removed.id)
            .cloned()
            .collect();

        if !incoming.is_empty() && !outgoing.is_empty() {
            let node_by_id: HashMap<&str, &WorkflowNode> = next_nodes.iter().map(|n| (n.id.as_str(), n)).collect();
            for src_id in &incoming {
                let Some(&src_node) = node_by_id.get(src_id.as_str()) else {
                    continue;
                };
                for tgt_id in &outgoing {
                    let Some(&tgt_node) = node_by_id.get(tgt_id.as_str()) else {
                        continue;
                    };
                    if edges.iter().any(|e| &e.source == src_id && &e.target == tgt_id) {
                        continue;
                    }
                    if validate_edge_connection(Some(src_id.as_str()), Some(tgt_id.as_str()), None, &next_nodes, &edges)
                        .is_valid
                    {
                        edges.push(build_edge(src_node, tgt_node));
                    }
                }
            }
        }
        edges
    };

    let removed_label = node_label(&removed);
    state.nodes = next_nodes;
    state.edges = next_edges;
    state.redo_stack.insert(0, removed);
    logs.push(GraphLog::new("info", format!("Removed operation: {removed_label}")));
    MutationResult { ok: true, state, logs }
}

pub fn redo(mut state: GraphState) -> MutationResult {
    let mut logs = Vec::new();
    if state.redo_stack.is_empty() {
        logs.push(GraphLog::new("warning", "Cannot redo: nothing to restore"));
        return MutationResult { ok: false, state, logs };
    }

    let node = state.redo_stack[0].clone();
    let label = node_label(&node);
    let Some(operation) = get_operation(&label) else {
        logs.push(GraphLog::new(
            "error",
            format!("Cannot redo unknown operation: {label}"),
        ));
        return MutationResult { ok: false, state, logs };
    };

    let current_ops = placed_labels(&state.nodes);
    if current_ops.iter().any(|l| l == &label) {
        state.redo_stack.remove(0);
        logs.push(GraphLog::new(
            "warning",
            format!("'{label}' is already in the workflow"),
        ));
        return MutationResult { ok: false, state, logs };
    }

    let missing: Vec<&str> = operation
        .dependencies
        .iter()
        .copied()
        .filter(|dep| !current_ops.iter().any(|l| l == dep))
        .collect();
    if !missing.is_empty() {
        logs.push(GraphLog::new(
            "error",
            format!("Cannot restore {label}. Missing dependencies: {}", missing.join(", ")),
        ));
        return MutationResult { ok: false, state, logs };
    }

    let existing_ids: HashSet<&str> = state.nodes.iter().map(|n| n.id.as_str()).collect();
    let mut restored_node = node;
    let mut allocated: Option<i64> = None;
    if existing_ids.contains(restored_node.id.as_str()) {
        let mut candidate_num = if state.next_id > 0 && state.next_id < MAX_SAFE_NEXT_ID {
            state.next_id
        } else {
            1
        };
        while existing_ids.contains(candidate_num.to_string().as_str()) {
            candidate_num += 1;
        }
        allocated = Some(candidate_num);
        restored_node.id = candidate_num.to_string();
    }

    let (next_nodes, next_edges) = plan_node_insertion(&state.nodes, &state.edges, restored_node.clone());
    let seq = validate_sequence(&next_nodes, Some(&next_edges));
    if !seq.is_valid {
        let first_err = seq.errors.first().cloned().unwrap_or_default();
        logs.push(GraphLog::new("error", format!("Cannot restore {label}: {first_err}")));
        return MutationResult { ok: false, state, logs };
    }

    if let Some(num) = allocated {
        state.next_id = num + 1;
    }
    state.nodes = next_nodes;
    state.edges = next_edges;
    state.history.push(restored_node.id);
    state.redo_stack.remove(0);
    logs.push(GraphLog::new("info", format!("Restored operation: {label}")));
    MutationResult { ok: true, state, logs }
}

pub fn replace_graph(
    next_nodes: Vec<WorkflowNode>,
    next_edges: Option<Vec<WorkflowEdge>>,
    next_id: Option<f64>,
) -> GraphState {
    let normalized = if next_nodes.is_empty() {
        vec![create_start_node()]
    } else {
        next_nodes
    };
    let resolved_edges = next_edges.unwrap_or_else(|| build_chain_edges(&normalized));
    let max_numeric_id = normalized.iter().fold(0i64, |max, n| match n.id.trim().parse::<f64>() {
        Ok(v) if v.is_finite() && v >= 0.0 && (v as i64) < MAX_SAFE_NEXT_ID => max.max(v.floor() as i64),
        _ => max,
    });
    let min_next_id = (max_numeric_id + 1).max(1);
    let valid_explicit = next_id
        .filter(|v| v.is_finite() && *v > 0.0 && (*v as i64) < MAX_SAFE_NEXT_ID)
        .map(|v| v.ceil() as i64);
    let computed_next_id = match valid_explicit {
        Some(v) => v.max(min_next_id),
        None => ((normalized.len() as i64) + 1).max(min_next_id),
    };
    GraphState {
        nodes: normalized,
        edges: resolved_edges,
        history: vec![],
        redo_stack: vec![],
        next_id: computed_next_id,
    }
}

fn is_supported_snapshot(record: &serde_json::Map<String, Value>) -> bool {
    let valid_nodes = matches!(record.get("nodes"), Some(Value::Array(items)) if items.iter().all(|item| {
        item.as_object()
            .and_then(|o| o.get("id"))
            .and_then(|v| v.as_str())
            .is_some_and(|s| !s.is_empty())
    }));
    let valid_edges = match record.get("edges") {
        None | Some(Value::Null) => true,
        Some(Value::Array(items)) => items.iter().all(|item| {
            item.as_object().is_some_and(|o| {
                o.get("source").and_then(|v| v.as_str()).is_some_and(|s| !s.is_empty())
                    && o.get("target").and_then(|v| v.as_str()).is_some_and(|s| !s.is_empty())
            })
        }),
        _ => false,
    };
    if record.get("format").and_then(|v| v.as_str()) == Some(SNAPSHOT_FORMAT) {
        return valid_nodes && valid_edges;
    }
    record.get("06062003").and_then(|v| v.as_bool()) == Some(true)
        && valid_nodes
        && matches!(record.get("edges"), Some(Value::Array(_)))
        && valid_edges
}

pub fn load_snapshot(raw: Value) -> MutationResult {
    let mut logs = Vec::new();
    let parsed = match raw {
        Value::String(s) => match serde_json::from_str::<Value>(&s) {
            Ok(v) => v,
            Err(e) => {
                logs.push(GraphLog::new("error", format!("Load failed: {e}")));
                return MutationResult {
                    ok: false,
                    state: replace_graph(vec![], None, None),
                    logs,
                };
            }
        },
        other => other,
    };

    let Some(incoming) = parsed.as_object() else {
        logs.push(GraphLog::new("error", "Invalid workflow file format"));
        return MutationResult {
            ok: false,
            state: replace_graph(vec![], None, None),
            logs,
        };
    };

    if !is_supported_snapshot(incoming) {
        logs.push(GraphLog::new("error", "Invalid workflow file format"));
        return MutationResult {
            ok: false,
            state: replace_graph(vec![], None, None),
            logs,
        };
    }

    let raw_nodes = incoming
        .get("nodes")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut loaded_nodes: Vec<WorkflowNode> = Vec::with_capacity(raw_nodes.len());
    for (index, mut item) in raw_nodes.into_iter().enumerate() {
        if let Some(obj) = item.as_object_mut() {
            let valid_pos = obj.get("position").and_then(|v| v.as_object()).and_then(|p| {
                let x = p.get("x").and_then(|v| v.as_f64()).filter(|n| n.is_finite())?;
                let y = p.get("y").and_then(|v| v.as_f64()).filter(|n| n.is_finite())?;
                Some((x, y))
            });
            if valid_pos.is_none() {
                let pos = node_position(index);
                obj.insert("position".into(), json!({ "x": pos.x, "y": pos.y }));
            }
        }
        let Ok(mut node) = serde_json::from_value::<WorkflowNode>(item) else {
            logs.push(GraphLog::new("error", "Invalid workflow file format"));
            return MutationResult {
                ok: false,
                state: replace_graph(vec![], None, None),
                logs,
            };
        };
        if let Some(obj) = node.data.as_object_mut() {
            if let Some(old_label) = obj.get("label").and_then(|v| v.as_str()).map(String::from) {
                let canon = canonical_operation_name(&old_label);
                if canon != old_label {
                    obj.insert("label".into(), json!(canon));
                    if let Some(op) = get_operation(canon) {
                        obj.insert("operationId".into(), json!(op.id));
                    }
                }
            }
        }
        loaded_nodes.push(node);
    }

    let raw_edges: Option<Vec<WorkflowEdge>> = match incoming.get("edges") {
        Some(Value::Array(arr)) => {
            let mut edges = Vec::with_capacity(arr.len());
            for (index, item) in arr.iter().enumerate() {
                let mut cloned = item.clone();
                if let Some(obj) = cloned.as_object_mut() {
                    let has_valid_id = obj.get("id").and_then(|v| v.as_str()).is_some_and(|s| !s.is_empty());
                    if !has_valid_id {
                        let src = obj.get("source").and_then(|v| v.as_str()).unwrap_or("");
                        let tgt = obj.get("target").and_then(|v| v.as_str()).unwrap_or("");
                        obj.insert("id".into(), json!(format!("e{src}-{tgt}-{index}")));
                    }
                }
                let Ok(edge) = serde_json::from_value::<WorkflowEdge>(cloned) else {
                    logs.push(GraphLog::new("error", "Invalid workflow file format"));
                    return MutationResult {
                        ok: false,
                        state: replace_graph(vec![], None, None),
                        logs,
                    };
                };
                edges.push(edge);
            }
            Some(edges)
        }
        _ => None,
    };

    let is_legacy_implicit_edges = incoming.get("format").and_then(|v| v.as_str()) != Some(SNAPSHOT_FORMAT)
        || incoming
            .get("version")
            .and_then(|v| v.as_f64())
            .map_or(true, |v| v < 3.0);

    let loaded_edges = match raw_edges {
        None => None,
        Some(e) if e.is_empty() && is_legacy_implicit_edges => None,
        Some(e) => Some(e),
    };

    let seq = validate_sequence(&loaded_nodes, loaded_edges.as_deref());
    if !seq.is_valid {
        logs.push(GraphLog::new(
            "error",
            format!("Workflow file has invalid sequence: {}", seq.errors.join(", ")),
        ));
        return MutationResult {
            ok: false,
            state: replace_graph(vec![], None, None),
            logs,
        };
    }

    let start_pos = loaded_nodes.iter().position(is_start_node);
    let normalized_nodes = if loaded_edges.is_none() {
        if let Some(idx) = start_pos {
            if idx != 0 {
                let start = loaded_nodes.remove(idx);
                loaded_nodes.insert(0, start);
            }
        }
        loaded_nodes
    } else {
        loaded_nodes
    };

    let parsed_next_id = incoming.get("nextId").and_then(|v| match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) if !s.trim().is_empty() => s.trim().parse::<f64>().ok(),
        _ => None,
    });

    let op_count = normalized_nodes.iter().filter(|n| !is_start_node(n)).count();
    let state = replace_graph(normalized_nodes, loaded_edges, parsed_next_id);
    logs.push(GraphLog::new(
        "success",
        format!("Loaded workflow with {op_count} operation(s)"),
    ));
    MutationResult { ok: true, state, logs }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workflow::operations::all_operation_names;
    use crate::workflow::planner::prerequisites_to_add;

    #[test]
    fn out_of_order_palette_clicks_yield_canonical_valid_chain() {
        let mut state = replace_graph(vec![], None, None);
        for target in [
            "4NF",
            "Report Generator",
            "ERD Generator",
            "Relation Detector",
            "Cardinality Analyzer",
            "SQL Generator",
            "Column Classifier",
        ] {
            let placed = placed_labels(&state.nodes);
            let add = prerequisites_to_add(target, &placed).unwrap().add;
            let res = add_operations_batch(state, &add);
            assert!(res.logs.iter().all(|l| l.level != "error"), "{:?}", res.logs);
            state = res.state;
        }
        assert_eq!(placed_labels(&state.nodes), all_operation_names());
        assert!(validate_sequence(&state.nodes, Some(&state.edges)).is_valid);
    }

    #[test]
    fn screenshot_invalid_pipeline_is_rejected() {
        let labels = [
            "Data Loader",
            "Data Cleaner",
            "Atomicity Checker",
            "Data Type Profiler",
            "1NF",
            "FD Miner",
            "2NF",
            "3NF",
            "BCNF",
            "4NF",
            "Lossless Check",
            "Dependency Preservation",
            "Report Generator",
            "Key Discovery",
            "Relation Detector",
            "Cardinality Analyzer",
            "ERD Generator",
            "Relation Generator",
            "SQL Generator",
            "Column Classifier",
        ];
        let mut nodes = vec![create_start_node()];
        for (i, l) in labels.iter().enumerate() {
            nodes.push(create_operation_node((i + 1).to_string(), l, i));
        }
        let edges = build_chain_edges(&nodes);
        let res = validate_sequence(&nodes, Some(&edges));
        assert!(!res.is_valid);
        assert!(res
            .errors
            .iter()
            .any(|e| e.contains("Report Generator") && e.contains("terminal")));
        assert!(res
            .errors
            .iter()
            .any(|e| e.contains("SQL Generator") && e.contains("Column Classifier")));
    }
}
