//! Workflow graph topology: petgraph-backed Kahn topological sort with deterministic priority
//! tie-breaking, cycle detection, and Start-node reachability analysis.

use crate::workflow::operations::get_operation;
use indexmap::IndexMap;
use petgraph::graph::{DiGraph, NodeIndex};
use petgraph::visit::Bfs;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub const START_NODE_ID: &str = "0";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Position {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowNode {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<Position>,
    #[serde(default)]
    pub data: Value,
    #[serde(flatten)]
    pub extra: IndexMap<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEdge {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub source: String,
    pub target: String,
    #[serde(flatten)]
    pub extra: IndexMap<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "camelCase"))]
#[serde(rename_all = "camelCase")]
pub struct TopologicalSortOptions {
    #[cfg_attr(test, ts(optional))]
    pub fallback_to_node_order_on_empty_edges: Option<bool>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopologicalSortResult {
    pub sorted_nodes: Vec<WorkflowNode>,
    pub sorted_labels: Vec<String>,
    pub operation_labels: Vec<String>,
    pub has_cycle: bool,
    pub cycle_nodes: Vec<String>,
    pub cycle_node_labels: Vec<String>,
    pub unreachable_node_labels: Vec<String>,
    pub errors: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
}

pub fn node_label(node: &WorkflowNode) -> String {
    match node.data.get("label") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

pub fn node_label_or_id(node: &WorkflowNode) -> String {
    let l = node_label(node);
    if !l.is_empty() {
        l
    } else if node.id == START_NODE_ID {
        "Start".to_string()
    } else {
        node.id.clone()
    }
}

pub fn is_start_node(node: &WorkflowNode) -> bool {
    node.id == START_NODE_ID || node_label(node).eq_ignore_ascii_case("start")
}

pub fn node_data_order(node: &WorkflowNode) -> Option<f64> {
    node.data
        .get("order")
        .and_then(|v| match v {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.parse::<f64>().ok(),
            _ => None,
        })
        .filter(|n| n.is_finite())
}

pub fn node_data_phase(node: &WorkflowNode) -> String {
    node.data
        .get("phase")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

/// Topologically sort workflow nodes based on directed edges using `petgraph` + priority-ordered
/// Kahn's algorithm with cycle detection and Start-node BFS reachability.
pub fn topological_sort_workflow(
    nodes: &[WorkflowNode],
    edges: &[WorkflowEdge],
    start_node_id: &str,
    fallback_when_empty: bool,
) -> TopologicalSortResult {
    let operation_nodes: Vec<WorkflowNode> = nodes.iter().filter(|n| n.id != start_node_id).cloned().collect();

    if nodes.is_empty() || operation_nodes.is_empty() {
        return TopologicalSortResult::default();
    }

    if edges.is_empty() && fallback_when_empty {
        let labels: Vec<String> = operation_nodes.iter().map(node_label).collect();
        return TopologicalSortResult {
            sorted_nodes: operation_nodes,
            sorted_labels: labels.clone(),
            operation_labels: labels,
            ..Default::default()
        };
    }

    // Last-wins Map semantics matching JS `new Map(); nodes.forEach(n => map.set(n.id, n))`.
    let mut node_map: IndexMap<String, WorkflowNode> = IndexMap::new();
    for n in nodes {
        node_map.insert(n.id.clone(), n.clone());
    }

    let valid_edges: Vec<&WorkflowEdge> = edges
        .iter()
        .filter(|e| node_map.contains_key(&e.source) && node_map.contains_key(&e.target))
        .collect();

    // Direct self-loop check
    if let Some(self_loop) = valid_edges.iter().find(|e| e.source == e.target) {
        let label = node_map
            .get(&self_loop.source)
            .map(node_label)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| self_loop.source.clone());
        let error_msg = format!("Cyclic dependency detected: node '{label}' connects to itself");
        return TopologicalSortResult {
            has_cycle: true,
            cycle_nodes: vec![label.clone()],
            cycle_node_labels: vec![label],
            errors: vec![error_msg.clone()],
            error_message: Some(error_msg),
            ..Default::default()
        };
    }

    // Build petgraph DiGraph with deduplicated directed edges
    let mut graph: DiGraph<String, ()> = DiGraph::with_capacity(node_map.len(), valid_edges.len());
    let mut id_to_idx: HashMap<String, NodeIndex> = HashMap::with_capacity(node_map.len());
    for id in node_map.keys() {
        let idx = graph.add_node(id.clone());
        id_to_idx.insert(id.clone(), idx);
    }

    let mut seen_pairs: HashSet<(NodeIndex, NodeIndex)> = HashSet::with_capacity(valid_edges.len());
    let mut in_degree: HashMap<NodeIndex, usize> = id_to_idx.values().map(|&idx| (idx, 0)).collect();
    for e in &valid_edges {
        let s = id_to_idx[&e.source];
        let t = id_to_idx[&e.target];
        if seen_pairs.insert((s, t)) {
            graph.add_edge(s, t, ());
            *in_degree.entry(t).or_insert(0) += 1;
        }
    }

    let priority = |idx: NodeIndex| -> f64 {
        let id = &graph[idx];
        if id == start_node_id {
            return -1.0;
        }
        let Some(node) = node_map.get(id) else {
            return 999.0;
        };
        let label = node_label(node);
        let config_order = get_operation(&label)
            .map(|op| f64::from(op.order))
            .or_else(|| node_data_order(node))
            .unwrap_or(99.0);
        let pos_x = node
            .position
            .as_ref()
            .map(|p| p.x)
            .filter(|x| x.is_finite())
            .unwrap_or(0.0);
        config_order * 10_000.0 + pos_x
    };

    let mut queue: Vec<NodeIndex> = node_map
        .keys()
        .map(|id| id_to_idx[id])
        .filter(|idx| in_degree[idx] == 0)
        .collect();

    let mut sorted_ids: Vec<String> = Vec::with_capacity(node_map.len());
    while !queue.is_empty() {
        queue.sort_by(|a, b| priority(*a).total_cmp(&priority(*b)));
        let curr = queue.remove(0);
        sorted_ids.push(graph[curr].clone());

        for neighbor in graph.neighbors(curr) {
            let deg = in_degree.get_mut(&neighbor).expect("node in map");
            *deg = deg.saturating_sub(1);
            if *deg == 0 {
                queue.push(neighbor);
            }
        }
    }

    // Cycle detection
    if sorted_ids.len() < node_map.len() {
        let cycle_labels: Vec<String> = node_map
            .iter()
            .filter(|(id, _)| in_degree[&id_to_idx[*id]] > 0)
            .map(|(id, node)| {
                let l = node_label(node);
                if l.is_empty() {
                    id.clone()
                } else {
                    l
                }
            })
            .collect();
        let error_msg = format!(
            "Workflow contains cyclic dependency involving: {}",
            cycle_labels.join(", ")
        );
        return TopologicalSortResult {
            has_cycle: true,
            cycle_nodes: cycle_labels.clone(),
            cycle_node_labels: cycle_labels,
            errors: vec![error_msg.clone()],
            error_message: Some(error_msg),
            ..Default::default()
        };
    }

    // Reachability via petgraph BFS from Start node (if present)
    let mut reachable: HashSet<String> = HashSet::with_capacity(node_map.len());
    if let Some(&start_idx) = id_to_idx.get(start_node_id) {
        let mut bfs = Bfs::new(&graph, start_idx);
        while let Some(idx) = bfs.next(&graph) {
            reachable.insert(graph[idx].clone());
        }
    } else {
        for id in &sorted_ids {
            reachable.insert(id.clone());
        }
    }

    let unreachable_node_labels: Vec<String> = node_map
        .iter()
        .filter(|(id, _)| id.as_str() != start_node_id && !reachable.contains(id.as_str()))
        .map(|(id, node)| {
            let l = node_label(node);
            if l.is_empty() {
                id.clone()
            } else {
                l
            }
        })
        .collect();

    let ordered_nodes: Vec<WorkflowNode> = sorted_ids
        .iter()
        .filter(|id| id.as_str() != start_node_id && reachable.contains(id.as_str()))
        .filter_map(|id| node_map.get(id).cloned())
        .collect();

    let operation_labels: Vec<String> = ordered_nodes.iter().map(node_label).collect();

    TopologicalSortResult {
        sorted_nodes: ordered_nodes,
        sorted_labels: operation_labels.clone(),
        operation_labels,
        has_cycle: false,
        cycle_nodes: vec![],
        cycle_node_labels: vec![],
        unreachable_node_labels,
        errors: vec![],
        error_message: None,
    }
}
