//! Workflow graphs owned by the engine, one per workspace.
//!
//! The interface sends what the user did ([`Action`]); the engine applies the graph rules (`graph.rs`, `rules.rs`,
//! `planner.rs`), keeps the result, and returns everything the interface draws ([`View`]). The interface never
//! changes the graph itself; it only shows the last view and, while an edge is dragged, looks up the targets the
//! engine said are valid ([`connectable_targets`]).

use crate::workflow::graph::{
    add_operations_batch, build_chain_edges, create_operation_node, create_start_node, load_snapshot, redo,
    replace_graph, try_add_operation, undo, GraphLog, GraphState,
};
use crate::workflow::operations::{all_operation_names, get_operation};
use crate::workflow::planner::{extension_for, prerequisites_to_add};
use crate::workflow::rules::{validate_edge_connection, validate_sequence, ValidationResult};
use crate::workflow::topology::{
    is_start_node, node_label, topological_sort_workflow, Position, WorkflowEdge, WorkflowNode, START_NODE_ID,
};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodePosition {
    pub id: String,
    pub position: Position,
}

/// What the user did.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Action {
    /// No change: return the current view.
    Get,
    AddOperation {
        label: String,
    },
    AddOperations {
        labels: Vec<String>,
    },
    /// Adds an operation and the steps it needs first, in order.
    AddWithPrerequisites {
        label: String,
    },
    /// Replaces the pipeline with these steps (in canonical order); the canvas is unchanged if any cannot be added.
    ReplaceSteps {
        labels: Vec<String>,
    },
    /// Applies a plan: `extend` appends what is missing (fails if the canvas does not fit the plan), otherwise
    /// the canvas is replaced. All or nothing.
    ApplyPlan {
        plan: Vec<String>,
        extend: bool,
    },
    /// Every operation, chained in canonical order.
    BuildFullPipeline,
    /// The phone's list: a step is added with its prerequisites, or removed with every step that needs it.
    ToggleStep {
        label: String,
    },
    /// The phone's first goal, so a new workspace can run right away.
    ApplyDefaultGoal,
    Connect {
        source: String,
        target: String,
        source_handle: Option<String>,
        target_handle: Option<String>,
    },
    RemoveEdges {
        ids: Vec<String>,
    },
    RemoveNodes {
        ids: Vec<String>,
    },
    MoveNodes {
        positions: Vec<NodePosition>,
    },
    Undo,
    Redo,
    Clear,
    Replace {
        nodes: Vec<WorkflowNode>,
        edges: Option<Vec<WorkflowEdge>>,
        next_id: Option<f64>,
    },
    Load {
        snapshot: Value,
    },
}

/// Everything the interface draws for one workspace.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub nodes: Vec<WorkflowNode>,
    pub edges: Vec<WorkflowEdge>,
    pub next_id: i64,
    pub can_undo: bool,
    pub can_redo: bool,
    /// The steps a run executes, in order (empty when the graph has a cycle or nothing is connected).
    pub operation_labels: Vec<String>,
    /// Every step on the canvas, connected or not.
    pub placed_operation_labels: Vec<String>,
    /// The placed steps in run order (the phone's list).
    pub ordered_steps: Vec<String>,
    /// Steps not yet placed whose every dependency is placed (the palette shows them as ready to add).
    pub ready_operations: Vec<String>,
    pub validation: ValidationResult,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub ok: bool,
    /// Operations added by this action, if any.
    pub added: Vec<String>,
    pub logs: Vec<GraphLog>,
    pub view: View,
}

fn store() -> &'static Mutex<HashMap<String, GraphState>> {
    static S: OnceLock<Mutex<HashMap<String, GraphState>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

fn empty() -> GraphState {
    GraphState {
        nodes: vec![create_start_node()],
        edges: vec![],
        history: vec![],
        redo_stack: vec![],
        next_id: 1,
    }
}

fn log(level: &str, message: impl Into<String>) -> GraphLog {
    serde_json::from_value(json!({ "level": level, "message": message.into() })).expect("GraphLog shape")
}

fn placed(state: &GraphState) -> Vec<String> {
    state
        .nodes
        .iter()
        .filter(|n| !is_start_node(n))
        .map(|n| node_label(n).to_string())
        .collect()
}

pub fn view(state: &GraphState) -> View {
    let start = state
        .nodes
        .iter()
        .find(|n| is_start_node(n))
        .map(|n| n.id.clone())
        .unwrap_or_else(|| START_NODE_ID.to_string());
    let topo = topological_sort_workflow(&state.nodes, &state.edges, &start, false);
    let placed = placed(state);
    View {
        nodes: state.nodes.clone(),
        edges: state.edges.clone(),
        next_id: state.next_id,
        can_undo: !placed.is_empty(),
        can_redo: !state.redo_stack.is_empty(),
        operation_labels: if topo.has_cycle { vec![] } else { topo.operation_labels },
        ordered_steps: crate::workflow::planner::ordered_ops(&placed),
        ready_operations: crate::workflow::operations::all_operation_names()
            .into_iter()
            .filter(|op| !placed.contains(op) && crate::workflow::planner::dependencies_met(op, &placed))
            .collect(),
        placed_operation_labels: placed,
        validation: validate_sequence(&state.nodes, Some(&state.edges)),
    }
}

/// Adds `labels` to a fresh graph; `None` (nothing changed) unless every one was added.
fn fresh_with(labels: &[String]) -> Option<(GraphState, Vec<GraphLog>)> {
    let res = add_operations_batch(empty(), labels);
    (res.added.len() == labels.len()).then_some((res.state, res.logs))
}

fn apply(state: GraphState, action: Action) -> (bool, Vec<String>, Vec<GraphLog>, GraphState) {
    match action {
        Action::Get => (true, vec![], vec![], state),
        Action::AddOperation { label } => {
            let res = try_add_operation(state.clone(), &label);
            let added = if res.ok { vec![label] } else { vec![] };
            (res.ok, added, res.logs, if res.ok { res.state } else { state })
        }
        Action::AddOperations { labels } => {
            let res = add_operations_batch(state.clone(), &labels);
            let ok = !res.added.is_empty() || labels.is_empty();
            (ok, res.added, res.logs, if ok { res.state } else { state })
        }
        Action::AddWithPrerequisites { label } => {
            let current = placed(&state);
            match prerequisites_to_add(&label, &current) {
                Err(e) => (false, vec![], vec![log("error", e)], state),
                Ok(pr) => {
                    let res = add_operations_batch(state.clone(), &pr.add);
                    let mut logs = res.logs;
                    let added_prereqs: Vec<&String> =
                        pr.prerequisites.iter().filter(|p| res.added.contains(p)).collect();
                    if res.added.contains(&label) && !added_prereqs.is_empty() {
                        let n = added_prereqs.len();
                        logs.push(log(
                            "info",
                            format!(
                                "Added {label} with {n} prerequisite{}: {}",
                                if n == 1 { "" } else { "s" },
                                added_prereqs.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")
                            ),
                        ));
                    }
                    let ok = !res.added.is_empty();
                    (ok, res.added, logs, if ok { res.state } else { state })
                }
            }
        }
        Action::ReplaceSteps { labels } => {
            let ordered = crate::workflow::planner::ordered_ops(&labels);
            match fresh_with(&ordered) {
                Some((next, logs)) => (true, ordered, logs, next),
                None => (
                    false,
                    vec![],
                    vec![log("error", "Could not build that pipeline. Nothing was changed.")],
                    state,
                ),
            }
        }
        Action::ApplyPlan { plan, extend } => {
            if plan.is_empty() || plan.iter().any(|p| get_operation(p).is_none()) {
                return (
                    false,
                    vec![],
                    vec![log(
                        "error",
                        "That request produced an invalid pipeline. Nothing was changed.",
                    )],
                    state,
                );
            }
            let current = placed(&state);
            if extend && !current.is_empty() {
                let Some(missing) = extension_for(&current, &plan) else {
                    return (
                        false,
                        vec![],
                        vec![log(
                            "error",
                            "This request cannot extend the current workflow. Use Replace.",
                        )],
                        state,
                    );
                };
                let res = add_operations_batch(state.clone(), &missing);
                if res.added.len() < missing.len() {
                    return (
                        false,
                        vec![],
                        vec![log(
                            "error",
                            "Could not apply pipeline changes to the current workflow.",
                        )],
                        state,
                    );
                }
                (true, res.added, res.logs, res.state)
            } else {
                match fresh_with(&plan) {
                    Some((next, logs)) => (true, plan, logs, next),
                    None => (
                        false,
                        vec![],
                        vec![log(
                            "error",
                            "Could not apply pipeline changes to the current workflow.",
                        )],
                        state,
                    ),
                }
            }
        }
        Action::BuildFullPipeline => {
            let start = state
                .nodes
                .iter()
                .find(|n| is_start_node(n))
                .cloned()
                .unwrap_or_else(create_start_node);
            let names = all_operation_names();
            let mut nodes = vec![start];
            nodes.extend(
                names
                    .iter()
                    .enumerate()
                    .map(|(i, l)| create_operation_node((i + 1).to_string(), l, i + 1)),
            );
            let edges = build_chain_edges(&nodes);
            let check = validate_sequence(&nodes, Some(&edges));
            if !check.is_valid {
                let msg = format!("Pipeline validation failed: {}", check.errors.join(", "));
                return (false, vec![], vec![log("error", msg)], state);
            }
            let next = replace_graph(nodes, Some(edges), None);
            (true, names, vec![], next)
        }
        Action::ToggleStep { label } => {
            let current = crate::workflow::planner::ordered_ops(&placed(&state));
            let removing = current.contains(&label);
            let t = crate::workflow::planner::toggle_step(&current, &label);
            match fresh_with(&t.steps) {
                Some((next, mut logs)) => {
                    if !t.also_changed.is_empty() {
                        let what = if removing { "Also removed" } else { "Also added" };
                        logs.push(log("info", format!("{what}: {}", t.also_changed.join(", "))));
                    }
                    let added = if removing { vec![] } else { t.steps.clone() };
                    (true, added, logs, next)
                }
                None => (false, vec![], vec![log("error", "Could not change that step.")], state),
            }
        }
        Action::ApplyDefaultGoal => {
            let plan = crate::workflow::operations::mobile_goals()
                .first()
                .map(crate::workflow::planner::plan_for_goal)
                .unwrap_or_default();
            match fresh_with(&plan) {
                Some((next, logs)) => (true, plan, logs, next),
                None => (false, vec![], vec![], state),
            }
        }
        Action::Connect {
            source,
            target,
            source_handle,
            target_handle,
        } => {
            let check = validate_edge_connection(Some(&source), Some(&target), None, &state.nodes, &state.edges);
            if !check.is_valid {
                let msg = check.error.unwrap_or_else(|| "Invalid connection".into());
                return (false, vec![], vec![log("error", msg)], state);
            }
            let label = |id: &str| {
                state
                    .nodes
                    .iter()
                    .find(|n| n.id == id)
                    .map(|n| node_label(n).to_string())
                    .unwrap_or_else(|| id.to_string())
            };
            let mut extra = IndexMap::new();
            if let Some(h) = source_handle {
                extra.insert("sourceHandle".into(), json!(h));
            }
            if let Some(h) = target_handle {
                extra.insert("targetHandle".into(), json!(h));
            }
            extra.insert(
                "markerEnd".into(),
                json!({ "type": "arrowclosed", "width": 18, "height": 18, "color": "#0d9488" }),
            );
            extra.insert("style".into(), json!({ "strokeWidth": 2.5 }));
            extra.insert("type".into(), json!("flow"));
            let message = format!("Connected: {} → {}", label(&source), label(&target));
            let mut next = state;
            next.edges.push(WorkflowEdge {
                id: Some(format!("xy-edge__{source}-{target}")),
                source,
                target,
                extra,
            });
            (true, vec![], vec![log("info", message)], next)
        }
        Action::RemoveEdges { ids } => {
            let mut next = state;
            next.edges
                .retain(|e| !e.id.as_deref().is_some_and(|id| ids.iter().any(|x| x == id)));
            (true, vec![], vec![], next)
        }
        Action::RemoveNodes { ids } => {
            // Start is never removed.
            let gone: HashSet<&String> = ids
                .iter()
                .filter(|id| state.nodes.iter().any(|n| &n.id == *id && !is_start_node(n)))
                .collect();
            let mut next = state.clone();
            next.nodes.retain(|n| !gone.contains(&n.id));
            next.edges
                .retain(|e| !gone.contains(&e.source) && !gone.contains(&e.target));
            next.history.retain(|h| !gone.contains(h));
            (true, vec![], vec![], next)
        }
        Action::MoveNodes { positions } => {
            let mut next = state;
            for p in positions {
                if let Some(n) = next.nodes.iter_mut().find(|n| n.id == p.id) {
                    n.position = Some(p.position);
                }
            }
            (true, vec![], vec![], next)
        }
        Action::Undo => {
            let res = undo(state.clone());
            (res.ok, vec![], res.logs, if res.ok { res.state } else { state })
        }
        Action::Redo => {
            let res = redo(state.clone());
            let changed = res.ok || res.state.redo_stack.len() != state.redo_stack.len();
            (res.ok, vec![], res.logs, if changed { res.state } else { state })
        }
        Action::Clear => (true, vec![], vec![], empty()),
        Action::Replace { nodes, edges, next_id } => (true, vec![], vec![], replace_graph(nodes, edges, next_id)),
        Action::Load { snapshot } => {
            let res = load_snapshot(snapshot);
            (res.ok, vec![], res.logs, if res.ok { res.state } else { state })
        }
    }
}

/// Applies `action` to the workspace's graph (a new workspace starts with just Start) and returns the result.
pub fn dispatch(workspace: &str, action: Action) -> Outcome {
    let mut s = store().lock().unwrap_or_else(|e| e.into_inner());
    let state = s.remove(workspace).unwrap_or_else(empty);
    let (ok, added, logs, next) = apply(state, action);
    let view = view(&next);
    s.insert(workspace.to_string(), next);
    Outcome { ok, added, logs, view }
}

/// The nodes an edge from `source` may connect to, by the engine's rules (asked when a drag starts).
pub fn connectable_targets(workspace: &str, source: &str) -> Vec<String> {
    let s = store().lock().unwrap_or_else(|e| e.into_inner());
    let Some(state) = s.get(workspace) else {
        return vec![];
    };
    state
        .nodes
        .iter()
        .filter(|n| validate_edge_connection(Some(source), Some(&n.id), None, &state.nodes, &state.edges).is_valid)
        .map(|n| n.id.clone())
        .collect()
}

/// Drops a closed workspace's graph.
pub fn forget(workspace: &str) {
    store().lock().unwrap_or_else(|e| e.into_inner()).remove(workspace);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ws(name: &str) -> String {
        format!("test-{name}-{:?}", std::thread::current().id())
    }

    fn act(w: &str, v: Value) -> Outcome {
        dispatch(w, serde_json::from_value(v).unwrap())
    }

    #[test]
    fn a_new_workspace_has_only_start() {
        let w = ws("new");
        let o = act(&w, json!({"type": "get"}));
        assert_eq!(o.view.nodes.len(), 1);
        assert!(o.view.placed_operation_labels.is_empty());
        assert!(!o.view.can_undo);
        forget(&w);
    }

    #[test]
    fn adds_with_prerequisites_and_reports_the_run_order() {
        let w = ws("prereq");
        let o = act(&w, json!({"type": "addWithPrerequisites", "label": "3NF"}));
        assert!(o.ok);
        assert!(o.added.contains(&"2NF".to_string()) && o.added.contains(&"3NF".to_string()));
        assert_eq!(o.view.operation_labels.last().map(String::as_str), Some("3NF"));
        assert!(o.view.validation.is_valid);
        assert!(o.logs.iter().any(|l| l.message.starts_with("Added 3NF with")));
        let undone = act(&w, json!({"type": "undo"}));
        assert!(undone.view.can_redo);
        forget(&w);
    }

    #[test]
    fn rejects_rule_breaking_edges_and_offers_valid_targets() {
        let w = ws("edges");
        act(
            &w,
            json!({"type": "addOperations", "labels": ["Data Loader", "Data Cleaner"]}),
        );
        let targets = connectable_targets(&w, START_NODE_ID);
        let bad = act(
            &w,
            json!({"type": "connect", "source": START_NODE_ID, "target": START_NODE_ID}),
        );
        assert!(!bad.ok);
        assert!(!targets.contains(&START_NODE_ID.to_string()));
        forget(&w);
    }

    #[test]
    fn plans_apply_all_or_nothing() {
        let w = ws("plan");
        act(&w, json!({"type": "replaceSteps", "labels": ["Data Loader"]}));
        let before = act(&w, json!({"type": "get"})).view.placed_operation_labels;
        let bad = act(&w, json!({"type": "applyPlan", "plan": ["Bogus"], "extend": false}));
        assert!(!bad.ok);
        assert_eq!(bad.view.placed_operation_labels, before, "nothing changed");
        let plan = crate::workflow::planner::plan_for(&["3NF".to_string()], &HashSet::new())
            .unwrap()
            .plan;
        let good = act(&w, json!({"type": "applyPlan", "plan": plan, "extend": true}));
        assert!(good.ok, "{:?}", good.logs);
        assert!(good.view.placed_operation_labels.contains(&"3NF".to_string()));
        forget(&w);
    }

    #[test]
    fn phone_toggles_and_default_goal() {
        let w = ws("phone");
        let g = act(&w, json!({"type": "applyDefaultGoal"}));
        assert!(g.ok && !g.view.ordered_steps.is_empty());
        let t = act(&w, json!({"type": "toggleStep", "label": "1NF"}));
        assert!(t.ok);
        assert!(!t.view.ordered_steps.contains(&"1NF".to_string()));
        forget(&w);
    }

    #[test]
    fn full_pipeline_moves_and_removals() {
        let w = ws("full");
        let o = act(&w, json!({"type": "buildFullPipeline"}));
        assert!(o.ok);
        assert_eq!(o.view.operation_labels, all_operation_names());
        let id = o.view.nodes[1].id.clone();
        let moved = act(
            &w,
            json!({"type": "moveNodes", "positions": [{"id": id, "position": {"x": 5.0, "y": 6.0}}]}),
        );
        assert_eq!(moved.view.nodes[1].position.as_ref().map(|p| p.x), Some(5.0));
        let removed = act(&w, json!({"type": "removeNodes", "ids": [id, START_NODE_ID]}));
        assert_eq!(removed.view.nodes.len(), o.view.nodes.len() - 1, "Start stays");
        forget(&w);
    }
}
