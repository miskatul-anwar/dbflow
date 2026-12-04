//! Deterministic layered + radial layout engine for all four academic ER notations
//! (Crow's foot / IE, Chen, Barker, UML). Produces exact bounding boxes and coordinates
//! shared by the interactive React Flow canvas and the standalone SVG/PNG/HTML exporters.

use crate::erd_dot::{ErdAttribute, ErdEntity, ErdJunctionLink, ErdModel, ErdRelationship};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ErdNotation {
    #[default]
    Crow,
    Chen,
    Barker,
    Uml,
}

impl ErdNotation {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Crow => "crow",
            Self::Chen => "chen",
            Self::Barker => "barker",
            Self::Uml => "uml",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s.to_ascii_lowercase().as_str() {
            "chen" => Self::Chen,
            "barker" => Self::Barker,
            "uml" => Self::Uml,
            _ => Self::Crow,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum ErdDirection {
    #[default]
    #[serde(rename = "TB")]
    Tb,
    #[serde(rename = "LR")]
    Lr,
}

impl ErdDirection {
    pub fn parse(s: &str) -> Self {
        if s.eq_ignore_ascii_case("LR") {
            Self::Lr
        } else {
            Self::Tb
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ErdNodeKind {
    #[default]
    Entity,
    Diamond,
    Attribute,
    JunctionDot,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ErdEdgeKind {
    #[default]
    Crow,
    Barker,
    UmlAssoc,
    UmlAssocClass,
    ChenRel,
    ChenAttr,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CrowMarker {
    OneExact,
    OneOptional,
    ManyMandatory,
    ManyOptional,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdLayoutNode {
    pub id: String,
    pub kind: ErdNodeKind,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entity: Option<ErdEntity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relationship: Option<ErdRelationship>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub junction: Option<ErdJunctionLink>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribute: Option<ErdAttribute>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_identifying: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub own_attributes_only: Option<bool>,
    /// Pre-filtered, notation-ordered attributes for entity boxes so the UI renders without re-filtering.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visible_attributes: Option<Vec<ErdAttribute>>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdLayoutEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub kind: ErdEdgeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub columns: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub referenced_columns: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub identifying: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub child_optional: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_total: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub one_to_one: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_marker: Option<CrowMarker>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub child_marker: Option<CrowMarker>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_mult: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_mult: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chen_cardinality: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_participation: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relationship: Option<ErdRelationship>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdBounds {
    pub min_x: f64,
    pub min_y: f64,
    pub max_x: f64,
    pub max_y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdLayoutGraph {
    pub notation: ErdNotation,
    pub direction: ErdDirection,
    pub show_attributes: bool,
    pub nodes: Vec<ErdLayoutNode>,
    pub edges: Vec<ErdLayoutEdge>,
    pub bounds: ErdBounds,
}

const CHAR_W: f64 = 7.4;
const MONO_W: f64 = 6.9;

/// Helper to compute UML multiplicity string (`1..1`, `0..1`, `0..*`, `1..*`).
pub fn uml_multiplicity(min_one: bool, many: bool) -> &'static str {
    match (min_one, many) {
        (true, true) => "1..*",
        (false, true) => "0..*",
        (true, false) => "1..1",
        (false, false) => "0..1",
    }
}

/// Compute Crow's-foot IE end markers for parent and child ends of a relationship.
pub fn crow_end_markers(rel: &ErdRelationship) -> (CrowMarker, CrowMarker) {
    let parent = if rel.child_optional {
        CrowMarker::OneOptional
    } else {
        CrowMarker::OneExact
    };
    let child = if rel.one_to_one {
        if rel.parent_total {
            CrowMarker::OneExact
        } else {
            CrowMarker::OneOptional
        }
    } else if rel.parent_total {
        CrowMarker::ManyMandatory
    } else {
        CrowMarker::ManyOptional
    };
    (parent, child)
}

/// Shared attribute filtering/ordering across layout, React nodes, and SVG export.
pub fn visible_entity_attributes(
    entity: &ErdEntity,
    notation: ErdNotation,
    show_attributes: bool,
    own_only: bool,
) -> Vec<ErdAttribute> {
    if !show_attributes {
        return Vec::new();
    }
    if notation == ErdNotation::Barker {
        let mut attrs: Vec<ErdAttribute> = entity.attributes.iter().filter(|a| !a.is_fk).cloned().collect();
        attrs.sort_by_key(|a| {
            if a.is_pk {
                0
            } else if a.is_optional {
                2
            } else {
                1
            }
        });
        return attrs;
    }
    if notation == ErdNotation::Uml && own_only {
        return entity.attributes.iter().filter(|a| !a.is_fk).cloned().collect();
    }
    entity.attributes.clone()
}

pub fn measure_entity_box(
    entity: &ErdEntity,
    notation: ErdNotation,
    show_attributes: bool,
    own_only: bool,
) -> (f64, f64) {
    if notation == ErdNotation::Chen {
        let title = entity.display_name.to_uppercase();
        let w = (title.chars().count() as f64 * 8.4 + 40.0).round().clamp(128.0, 280.0);
        let h = if entity.is_weak { 54.0 } else { 46.0 };
        return (w, h);
    }
    let attrs = visible_entity_attributes(entity, notation, show_attributes, own_only);
    let title_len = entity.display_name.chars().count();
    let mut max_row_w = (title_len as f64 * 8.6 + 68.0).round();
    for a in &attrs {
        match notation {
            ErdNotation::Crow => {
                let badge_w = if a.is_pk && a.is_fk {
                    56.0
                } else if a.is_pk || a.is_fk {
                    38.0
                } else {
                    16.0
                };
                let name_w = (a.name.chars().count() as f64 * CHAR_W).round();
                let type_w = if !a.data_type.is_empty() {
                    (a.data_type.chars().count() as f64 * MONO_W + 20.0).round()
                } else {
                    12.0
                };
                max_row_w = max_row_w.max(badge_w + name_w + type_w + 44.0);
            }
            ErdNotation::Barker => {
                let name_w = (a.name.chars().count() as f64 * CHAR_W).round();
                max_row_w = max_row_w.max(name_w + 64.0);
            }
            ErdNotation::Uml | ErdNotation::Chen => {
                let mut tags = Vec::new();
                if a.is_pk && !own_only {
                    tags.push("PK");
                }
                if a.is_fk && !own_only {
                    tags.push("FK");
                }
                let mut line = a.name.clone();
                if !a.data_type.is_empty() {
                    line.push_str(" : ");
                    line.push_str(&a.data_type);
                }
                if !tags.is_empty() {
                    line.push_str(" {");
                    line.push_str(&tags.join(", "));
                    line.push('}');
                }
                max_row_w = max_row_w.max((line.chars().count() as f64 * MONO_W + 36.0).round());
            }
        }
    }
    let width = max_row_w.clamp(196.0, 390.0);
    let header_h = 40.0;
    let row_h = 26.0;
    let has_pk_sep = notation == ErdNotation::Crow && attrs.iter().any(|a| a.is_pk) && attrs.iter().any(|a| !a.is_pk);
    let body_h = if !attrs.is_empty() {
        attrs.len() as f64 * row_h + if has_pk_sep { 10.0 } else { 8.0 } + 6.0
    } else if notation == ErdNotation::Uml {
        20.0
    } else {
        4.0
    };
    (width, header_h + body_h)
}

fn measure_diamond(label: &str) -> (f64, f64) {
    let w = (label.chars().count() as f64 * 7.8 + 54.0).round().clamp(112.0, 220.0);
    let h = (w * 0.48).round().max(58.0);
    (w, h)
}

fn measure_oval(name: &str) -> (f64, f64) {
    let w = (name.chars().count() as f64 * 7.2 + 34.0).round().clamp(88.0, 200.0);
    (w, 34.0)
}

/// Exact ray intersection from center of `node` toward `target` onto the node's visual boundary.
pub fn boundary_anchor(node: &ErdLayoutNode, target: Point) -> Point {
    let cx = node.x + node.width / 2.0;
    let cy = node.y + node.height / 2.0;
    let dx = target.x - cx;
    let dy = target.y - cy;
    let hw = (node.width / 2.0).max(1.0);
    let hh = (node.height / 2.0).max(1.0);
    if dx.hypot(dy) < 1e-4 {
        return Point { x: cx, y: cy };
    }

    match node.kind {
        ErdNodeKind::Diamond => {
            let denom = dx.abs() / hw + dy.abs() / hh;
            let t = if denom > 0.0 { 1.0 / denom } else { 1.0 };
            Point {
                x: cx + dx * t,
                y: cy + dy * t,
            }
        }
        ErdNodeKind::Attribute | ErdNodeKind::JunctionDot => {
            let denom = (dx / hw).hypot(dy / hh);
            let t = if denom > 0.0 { 1.0 / denom } else { 1.0 };
            Point {
                x: cx + dx * t,
                y: cy + dy * t,
            }
        }
        ErdNodeKind::Entity => {
            let tx = if dx.abs() > 1e-6 { hw / dx.abs() } else { f64::INFINITY };
            let ty = if dy.abs() > 1e-6 { hh / dy.abs() } else { f64::INFINITY };
            let t = tx.min(ty);
            Point {
                x: cx + dx * t,
                y: cy + dy * t,
            }
        }
    }
}

struct ComponentLayoutResult {
    positions: Vec<(usize, f64, f64)>,
    width: f64,
    height: f64,
}

fn layout_component(
    comp: &[usize],
    nodes: &[ErdLayoutNode],
    adj_out: &[Vec<usize>],
    direction: ErdDirection,
    rank_gap: f64,
    node_gap: f64,
) -> ComponentLayoutResult {
    let comp_set: HashSet<usize> = comp.iter().copied().collect();
    let mut in_deg: HashMap<usize, usize> = comp.iter().map(|&i| (i, 0)).collect();
    let mut local_out: HashMap<usize, Vec<usize>> = HashMap::with_capacity(comp.len());
    for &i in comp {
        let outs: Vec<usize> = adj_out[i].iter().copied().filter(|t| comp_set.contains(t)).collect();
        for &t in &outs {
            *in_deg.entry(t).or_insert(0) += 1;
        }
        local_out.insert(i, outs);
    }

    let mut rank: HashMap<usize, usize> = HashMap::with_capacity(comp.len());
    let mut queue: VecDeque<usize> = VecDeque::new();
    for &i in comp {
        if in_deg.get(&i).copied().unwrap_or(0) == 0 {
            rank.insert(i, 0);
            queue.push_back(i);
        }
    }
    if queue.is_empty() {
        // Pure cycle: seed from node with highest out-degree.
        let seed = *comp
            .iter()
            .max_by_key(|&&i| local_out.get(&i).map(|v| v.len()).unwrap_or(0))
            .unwrap();
        rank.insert(seed, 0);
        queue.push_back(seed);
    }

    let mut seen_edge_count: HashMap<usize, usize> = HashMap::new();
    let mut guard = 0usize;
    let max_guard = comp.len() * comp.len() + 100;
    while let Some(u) = queue.pop_front() {
        if guard >= max_guard {
            break;
        }
        guard += 1;
        let ru = rank.get(&u).copied().unwrap_or(0);
        if let Some(outs) = local_out.get(&u) {
            for &v in outs {
                let next_rank = ru + 1;
                let cur_rank = rank.get(&v).copied();
                if cur_rank.map_or(true, |r| r < next_rank) && next_rank < comp.len() {
                    rank.insert(v, next_rank);
                    let count = seen_edge_count.entry(v).or_insert(0);
                    *count += 1;
                    if *count <= comp.len() {
                        queue.push_back(v);
                    }
                }
            }
        }
    }
    for &i in comp {
        rank.entry(i).or_insert(0);
    }

    let max_rank = comp.iter().map(|i| rank[i]).max().unwrap_or(0);
    let mut layers: Vec<Vec<usize>> = vec![Vec::new(); max_rank + 1];
    for &i in comp {
        layers[rank[&i]].push(i);
    }

    // Two barycenter sweeps to reduce edge crossings.
    let mut pos_index: HashMap<usize, usize> = HashMap::with_capacity(comp.len());
    let refresh_pos = |layers: &[Vec<usize>], pos_index: &mut HashMap<usize, usize>| {
        for layer in layers {
            for (idx, &nid) in layer.iter().enumerate() {
                pos_index.insert(nid, idx);
            }
        }
    };
    refresh_pos(&layers, &mut pos_index);
    for _pass in 0..2 {
        for l in 1..layers.len() {
            let avg_map: HashMap<usize, f64> = layers[l]
                .iter()
                .map(|&id| {
                    let mut sum = 0.0;
                    let mut cnt = 0usize;
                    for &p in comp {
                        if local_out.get(&p).is_some_and(|outs| outs.contains(&id)) {
                            sum += pos_index.get(&p).copied().unwrap_or(0) as f64;
                            cnt += 1;
                        }
                    }
                    let val = if cnt == 0 {
                        pos_index.get(&id).copied().unwrap_or(0) as f64
                    } else {
                        sum / cnt as f64
                    };
                    (id, val)
                })
                .collect();
            layers[l].sort_by(|a, b| avg_map[a].partial_cmp(&avg_map[b]).unwrap_or(std::cmp::Ordering::Equal));
            refresh_pos(&layers, &mut pos_index);
        }
    }

    let primary_span = |i: usize| match direction {
        ErdDirection::Tb => nodes[i].width,
        ErdDirection::Lr => nodes[i].height,
    };
    let cross_span = |i: usize| match direction {
        ErdDirection::Tb => nodes[i].height,
        ErdDirection::Lr => nodes[i].width,
    };

    let layer_primary: Vec<f64> = layers
        .iter()
        .map(|layer| {
            let sum: f64 = layer.iter().map(|&i| primary_span(i)).sum();
            sum + (layer.len().saturating_sub(1) as f64) * node_gap
        })
        .collect();
    let layer_cross: Vec<f64> = layers
        .iter()
        .map(|layer| layer.iter().map(|&i| cross_span(i)).fold(0.0_f64, f64::max))
        .collect();
    let max_primary = layer_primary.iter().copied().fold(0.0_f64, f64::max);
    let total_cross: f64 = layer_cross.iter().sum::<f64>() + (layers.len().saturating_sub(1) as f64) * rank_gap;

    let (comp_w, comp_h) = match direction {
        ErdDirection::Tb => (max_primary, total_cross),
        ErdDirection::Lr => (total_cross, max_primary),
    };

    let mut positions = Vec::with_capacity(comp.len());
    let mut cross_offset = 0.0;
    for (l, layer) in layers.iter().enumerate() {
        let mut prim_offset = ((max_primary - layer_primary[l]) / 2.0).round();
        for &i in layer {
            let (x, y) = match direction {
                ErdDirection::Tb => (
                    prim_offset,
                    cross_offset + ((layer_cross[l] - nodes[i].height) / 2.0).round(),
                ),
                ErdDirection::Lr => (
                    cross_offset + ((layer_cross[l] - nodes[i].width) / 2.0).round(),
                    prim_offset,
                ),
            };
            positions.push((i, x, y));
            prim_offset += primary_span(i) + node_gap;
        }
        cross_offset += layer_cross[l] + rank_gap;
    }

    ComponentLayoutResult {
        positions,
        width: comp_w,
        height: comp_h,
    }
}

/// Connected-component layered layout (Sugiyama-style ranking + barycenter ordering),
/// with isolated/standalone nodes placed in a clean balanced grid.
/// Multiple connected components are ranked and ordered in parallel via rayon on native builds.
fn layout_directed_graph(
    nodes: &mut [ErdLayoutNode],
    directed_pairs: &[(String, String)],
    direction: ErdDirection,
    rank_gap: f64,
    node_gap: f64,
    component_gap: f64,
) {
    if nodes.is_empty() {
        return;
    }
    let idx_by_id: HashMap<&str, usize> = nodes.iter().enumerate().map(|(i, n)| (n.id.as_str(), i)).collect();
    let mut adj_out: Vec<Vec<usize>> = vec![Vec::new(); nodes.len()];
    let mut adj_undir: Vec<Vec<usize>> = vec![Vec::new(); nodes.len()];
    let mut adj_undir_set: Vec<HashSet<usize>> = vec![HashSet::new(); nodes.len()];

    for (u_id, v_id) in directed_pairs {
        if u_id == v_id {
            continue;
        }
        if let (Some(&u), Some(&v)) = (idx_by_id.get(u_id.as_str()), idx_by_id.get(v_id.as_str())) {
            adj_out[u].push(v);
            if adj_undir_set[u].insert(v) {
                adj_undir[u].push(v);
            }
            if adj_undir_set[v].insert(u) {
                adj_undir[v].push(u);
            }
        }
    }

    // Split into connected components vs isolated standalone nodes.
    let mut visited = vec![false; nodes.len()];
    let mut connected_comps: Vec<Vec<usize>> = Vec::new();
    let mut isolated: Vec<usize> = Vec::new();
    for i in 0..nodes.len() {
        if visited[i] {
            continue;
        }
        if adj_undir[i].is_empty() {
            visited[i] = true;
            isolated.push(i);
            continue;
        }
        let mut comp = Vec::new();
        let mut queue = VecDeque::new();
        visited[i] = true;
        queue.push_back(i);
        while let Some(cur) = queue.pop_front() {
            comp.push(cur);
            for &nb in &adj_undir[cur] {
                if !visited[nb] {
                    visited[nb] = true;
                    queue.push_back(nb);
                }
            }
        }
        connected_comps.push(comp);
    }

    // Largest components first so the primary schema anchors the top-left.
    connected_comps.sort_by_key(|a| std::cmp::Reverse(a.len()));

    // Compute internal layout of each connected component (in parallel on native builds).
    let comp_layouts: Vec<ComponentLayoutResult> = if connected_comps.len() > 1 {
        crate::par_map(&connected_comps, |comp| {
            layout_component(comp, nodes, &adj_out, direction, rank_gap, node_gap)
        })
    } else {
        connected_comps
            .iter()
            .map(|comp| layout_component(comp, nodes, &adj_out, direction, rank_gap, node_gap))
            .collect()
    };

    let mut cursor_x = 0.0;
    let mut cursor_y = 0.0;
    let mut row_max_h = 0.0_f64;
    let max_row_w = 1480.0;

    for cl in comp_layouts {
        if cursor_x > 0.0 && cursor_x + cl.width > max_row_w {
            cursor_x = 0.0;
            cursor_y += row_max_h + component_gap;
            row_max_h = 0.0;
        }
        for (idx, rx, ry) in cl.positions {
            nodes[idx].x = cursor_x + rx;
            nodes[idx].y = cursor_y + ry;
        }
        cursor_x += cl.width + component_gap;
        row_max_h = row_max_h.max(cl.height);
    }

    // Place isolated / standalone entities in a neat grid below connected components.
    if !isolated.is_empty() {
        let start_y = if !connected_comps.is_empty() {
            cursor_y + row_max_h + component_gap
        } else {
            0.0
        };
        let cols = ((isolated.len() as f64).sqrt().ceil() as usize).clamp(1, 4);
        let row_count = isolated.len().div_ceil(cols);
        let mut col_widths = vec![0.0_f64; cols];
        let mut row_heights = vec![0.0_f64; row_count];
        for (idx, &ni) in isolated.iter().enumerate() {
            let c = idx % cols;
            let r = idx / cols;
            col_widths[c] = col_widths[c].max(nodes[ni].width);
            row_heights[r] = row_heights[r].max(nodes[ni].height);
        }
        let mut col_x = Vec::with_capacity(cols);
        let mut acc_x = 0.0;
        for &w in &col_widths {
            col_x.push(acc_x);
            acc_x += w + node_gap;
        }
        let mut row_y = Vec::with_capacity(row_count);
        let mut acc_y = start_y;
        for &h in &row_heights {
            row_y.push(acc_y);
            acc_y += h + (rank_gap * 0.7).round();
        }
        for (idx, &ni) in isolated.iter().enumerate() {
            let c = idx % cols;
            let r = idx / cols;
            nodes[ni].x = col_x[c] + ((col_widths[c] - nodes[ni].width) / 2.0).round();
            nodes[ni].y = row_y[r];
        }
    }
}

pub fn compute_bounds(nodes: &[ErdLayoutNode]) -> ErdBounds {
    if nodes.is_empty() {
        return ErdBounds {
            min_x: 0.0,
            min_y: 0.0,
            max_x: 400.0,
            max_y: 240.0,
            width: 400.0,
            height: 240.0,
        };
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for n in nodes {
        min_x = min_x.min(n.x);
        min_y = min_y.min(n.y);
        max_x = max_x.max(n.x + n.width);
        max_y = max_y.max(n.y + n.height);
    }
    ErdBounds {
        min_x,
        min_y,
        max_x,
        max_y,
        width: (max_x - min_x).max(1.0),
        height: (max_y - min_y).max(1.0),
    }
}

/// Build the complete positioned layout graph for a given ER model and notation.
pub fn build_erd_layout(
    model: &ErdModel,
    notation: ErdNotation,
    show_attributes: bool,
    direction: ErdDirection,
) -> ErdLayoutGraph {
    let mut nodes: Vec<ErdLayoutNode> = Vec::new();
    let mut edges: Vec<ErdLayoutEdge> = Vec::new();
    let mut directed_pairs: Vec<(String, String)> = Vec::new();

    match notation {
        ErdNotation::Chen => {
            let entity_by_id: HashMap<&str, &ErdEntity> = model.entities.iter().map(|e| (e.id.as_str(), e)).collect();
            let junction_ids: HashSet<&str> = model.junctions.iter().map(|j| j.junction_id.as_str()).collect();

            // 1. Entity rectangles (skip junction tables; they become M:N diamonds).
            for e in &model.entities {
                if junction_ids.contains(e.id.as_str()) {
                    continue;
                }
                let (width, height) = measure_entity_box(e, ErdNotation::Chen, false, false);
                nodes.push(ErdLayoutNode {
                    id: e.id.clone(),
                    kind: ErdNodeKind::Entity,
                    x: 0.0,
                    y: 0.0,
                    width,
                    height,
                    label: e.display_name.to_uppercase(),
                    entity: Some(e.clone()),
                    visible_attributes: Some(Vec::new()),
                    ..Default::default()
                });
            }

            // 2. Relationship diamonds for non-junction foreign keys.
            for rel in &model.relationships {
                if junction_ids.contains(rel.child_id.as_str()) || junction_ids.contains(rel.parent_id.as_str()) {
                    continue;
                }
                let child = entity_by_id.get(rel.child_id.as_str());
                let is_identifying = child.is_some_and(|c| c.is_weak) && rel.identifying;
                let (width, height) = measure_diamond(&rel.label);
                let did = format!("d_{}", rel.id);
                nodes.push(ErdLayoutNode {
                    id: did.clone(),
                    kind: ErdNodeKind::Diamond,
                    x: 0.0,
                    y: 0.0,
                    width,
                    height,
                    label: rel.label.clone(),
                    relationship: Some(rel.clone()),
                    is_identifying: Some(is_identifying),
                    ..Default::default()
                });
                directed_pairs.push((rel.parent_id.clone(), did.clone()));
                directed_pairs.push((did.clone(), rel.child_id.clone()));
                edges.push(ErdLayoutEdge {
                    id: format!("{did}_p"),
                    source: rel.parent_id.clone(),
                    target: did.clone(),
                    kind: ErdEdgeKind::ChenRel,
                    chen_cardinality: Some("1".into()),
                    total_participation: Some(rel.parent_total),
                    relationship: Some(rel.clone()),
                    ..Default::default()
                });
                edges.push(ErdLayoutEdge {
                    id: format!("{did}_c"),
                    source: did,
                    target: rel.child_id.clone(),
                    kind: ErdEdgeKind::ChenRel,
                    chen_cardinality: Some(if rel.one_to_one { "1" } else { "N" }.into()),
                    total_participation: Some(!rel.child_optional),
                    relationship: Some(rel.clone()),
                    ..Default::default()
                });
            }

            // 3. Junction tables as M:N diamonds.
            for j in &model.junctions {
                let label = j.junction_name.to_uppercase();
                let (width, height) = measure_diamond(&label);
                let did = format!("dj_{}", j.junction_id);
                nodes.push(ErdLayoutNode {
                    id: did.clone(),
                    kind: ErdNodeKind::Diamond,
                    x: 0.0,
                    y: 0.0,
                    width,
                    height,
                    label,
                    junction: Some(j.clone()),
                    ..Default::default()
                });
                directed_pairs.push((j.entity_a_id.clone(), did.clone()));
                directed_pairs.push((did.clone(), j.entity_b_id.clone()));
                edges.push(ErdLayoutEdge {
                    id: format!("{did}_a"),
                    source: j.entity_a_id.clone(),
                    target: did.clone(),
                    kind: ErdEdgeKind::ChenRel,
                    chen_cardinality: Some("M".into()),
                    total_participation: Some(j.a_total),
                    ..Default::default()
                });
                edges.push(ErdLayoutEdge {
                    id: format!("{did}_b"),
                    source: did,
                    target: j.entity_b_id.clone(),
                    kind: ErdEdgeKind::ChenRel,
                    chen_cardinality: Some("N".into()),
                    total_participation: Some(j.b_total),
                    ..Default::default()
                });
            }

            let skeleton_gap = if show_attributes { 260.0 } else { 100.0 };
            let node_gap = if show_attributes { 420.0 } else { 80.0 };
            let comp_gap = if show_attributes { 460.0 } else { 120.0 };
            layout_directed_graph(&mut nodes, &directed_pairs, direction, skeleton_gap, node_gap, comp_gap);

            // 4. Fan attribute ovals cleanly around each entity and junction diamond.
            if show_attributes {
                let node_pos: HashMap<String, (f64, f64, f64, f64)> = nodes
                    .iter()
                    .map(|n| (n.id.clone(), (n.x, n.y, n.width, n.height)))
                    .collect();
                let mut blocked_angles: HashMap<String, Vec<f64>> = HashMap::new();
                for e in &edges {
                    if let (Some(&(ax, ay, aw, ah)), Some(&(bx, by, bw, bh))) =
                        (node_pos.get(&e.source), node_pos.get(&e.target))
                    {
                        let acx = ax + aw / 2.0;
                        let acy = ay + ah / 2.0;
                        let bcx = bx + bw / 2.0;
                        let bcy = by + bh / 2.0;
                        blocked_angles
                            .entry(e.source.clone())
                            .or_default()
                            .push((bcy - acy).atan2(bcx - acx));
                        blocked_angles
                            .entry(e.target.clone())
                            .or_default()
                            .push((acy - bcy).atan2(acx - bcx));
                    }
                }

                let skeleton_len = nodes.len();
                let mut extra_nodes = Vec::new();
                let mut extra_edges = Vec::new();
                for owner in nodes.iter().take(skeleton_len) {
                    let attrs: Vec<ErdAttribute> = if owner.kind == ErdNodeKind::Entity {
                        owner
                            .entity
                            .as_ref()
                            .map(|e| e.attributes.iter().filter(|a| !a.is_fk).cloned().collect())
                            .unwrap_or_default()
                    } else if owner.kind == ErdNodeKind::Diamond {
                        owner
                            .junction
                            .as_ref()
                            .map(|j| j.own_attributes.clone())
                            .unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    if attrs.is_empty() {
                        continue;
                    }
                    let cx = owner.x + owner.width / 2.0;
                    let cy = owner.y + owner.height / 2.0;
                    let rx = owner.width / 2.0 + 106.0 + (attrs.len() as f64 * 10.0).min(180.0);
                    let ry = owner.height / 2.0 + 78.0 + (attrs.len() as f64 * 8.0).min(150.0);

                    let mut start_angle = -std::f64::consts::FRAC_PI_2;
                    if let Some(blocked) = blocked_angles.get(&owner.id) {
                        if !blocked.is_empty() {
                            let sx: f64 = blocked.iter().map(|a| a.cos()).sum();
                            let sy: f64 = blocked.iter().map(|a| a.sin()).sum();
                            if sx.hypot(sy) > 0.01 {
                                start_angle = (-sy).atan2(-sx);
                            }
                        }
                    }
                    let total_arc = if attrs.len() <= 4 {
                        std::f64::consts::PI * 1.15
                    } else {
                        std::f64::consts::PI * 1.85
                    };
                    for (idx, attr) in attrs.iter().enumerate() {
                        let frac = if attrs.len() == 1 {
                            0.0
                        } else {
                            idx as f64 / (attrs.len() - 1) as f64 - 0.5
                        };
                        let angle = start_angle + frac * total_arc;
                        let (width, height) = measure_oval(&attr.name);
                        let aid = format!("a_{}_{idx}", owner.id);
                        extra_nodes.push(ErdLayoutNode {
                            id: aid.clone(),
                            kind: ErdNodeKind::Attribute,
                            x: (cx + angle.cos() * rx - width / 2.0).round(),
                            y: (cy + angle.sin() * ry - height / 2.0).round(),
                            width,
                            height,
                            label: attr.name.clone(),
                            attribute: Some(attr.clone()),
                            owner_id: Some(owner.id.clone()),
                            ..Default::default()
                        });
                        extra_edges.push(ErdLayoutEdge {
                            id: format!("ea_{aid}"),
                            source: owner.id.clone(),
                            target: aid,
                            kind: ErdEdgeKind::ChenAttr,
                            ..Default::default()
                        });
                    }
                }
                nodes.extend(extra_nodes);
                edges.extend(extra_edges);
            }
        }
        ErdNotation::Uml => {
            let referenced_as_parent: HashSet<&str> =
                model.relationships.iter().map(|r| r.parent_id.as_str()).collect();
            let plain_junction_ids: HashSet<&str> = model
                .entities
                .iter()
                .filter(|e| e.is_plain_junction && !referenced_as_parent.contains(e.id.as_str()))
                .map(|e| e.id.as_str())
                .collect();
            let junction_ids: HashSet<&str> = model.junctions.iter().map(|j| j.junction_id.as_str()).collect();

            for e in &model.entities {
                if plain_junction_ids.contains(e.id.as_str()) {
                    continue;
                }
                let own_only = junction_ids.contains(e.id.as_str());
                let (width, height) = measure_entity_box(e, ErdNotation::Uml, show_attributes, own_only);
                let vis = visible_entity_attributes(e, ErdNotation::Uml, show_attributes, own_only);
                nodes.push(ErdLayoutNode {
                    id: e.id.clone(),
                    kind: ErdNodeKind::Entity,
                    x: 0.0,
                    y: 0.0,
                    width,
                    height,
                    label: e.display_name.clone(),
                    entity: Some(e.clone()),
                    own_attributes_only: Some(own_only),
                    visible_attributes: Some(vis),
                    ..Default::default()
                });
            }

            for rel in &model.relationships {
                if junction_ids.contains(rel.child_id.as_str()) {
                    continue;
                }
                directed_pairs.push((rel.parent_id.clone(), rel.child_id.clone()));
                edges.push(ErdLayoutEdge {
                    id: format!("u_{}", rel.id),
                    source: rel.parent_id.clone(),
                    target: rel.child_id.clone(),
                    kind: ErdEdgeKind::UmlAssoc,
                    source_mult: Some(uml_multiplicity(!rel.child_optional, false).into()),
                    target_mult: Some(uml_multiplicity(rel.parent_total, !rel.one_to_one).into()),
                    columns: Some(rel.columns.clone()),
                    referenced_columns: Some(rel.referenced_columns.clone()),
                    relationship: Some(rel.clone()),
                    ..Default::default()
                });
            }

            for j in &model.junctions {
                let at_a = uml_multiplicity(j.b_total, true);
                let at_b = uml_multiplicity(j.a_total, true);
                if plain_junction_ids.contains(j.junction_id.as_str()) {
                    directed_pairs.push((j.entity_a_id.clone(), j.entity_b_id.clone()));
                    edges.push(ErdLayoutEdge {
                        id: format!("uj_{}", j.id),
                        source: j.entity_a_id.clone(),
                        target: j.entity_b_id.clone(),
                        kind: ErdEdgeKind::UmlAssoc,
                        source_mult: Some(at_a.into()),
                        target_mult: Some(at_b.into()),
                        label: Some(j.junction_name.clone()),
                        ..Default::default()
                    });
                } else {
                    let mid_id = format!("um_{}", j.id);
                    nodes.push(ErdLayoutNode {
                        id: mid_id.clone(),
                        kind: ErdNodeKind::JunctionDot,
                        x: 0.0,
                        y: 0.0,
                        width: 12.0,
                        height: 12.0,
                        label: String::new(),
                        ..Default::default()
                    });
                    directed_pairs.push((j.entity_a_id.clone(), mid_id.clone()));
                    directed_pairs.push((mid_id.clone(), j.entity_b_id.clone()));
                    directed_pairs.push((mid_id.clone(), j.junction_id.clone()));
                    edges.push(ErdLayoutEdge {
                        id: format!("uj_{}_a", j.id),
                        source: j.entity_a_id.clone(),
                        target: mid_id.clone(),
                        kind: ErdEdgeKind::UmlAssoc,
                        source_mult: Some(at_a.into()),
                        ..Default::default()
                    });
                    edges.push(ErdLayoutEdge {
                        id: format!("uj_{}_b", j.id),
                        source: mid_id.clone(),
                        target: j.entity_b_id.clone(),
                        kind: ErdEdgeKind::UmlAssoc,
                        target_mult: Some(at_b.into()),
                        ..Default::default()
                    });
                    edges.push(ErdLayoutEdge {
                        id: format!("uj_{}_c", j.id),
                        source: mid_id,
                        target: j.junction_id.clone(),
                        kind: ErdEdgeKind::UmlAssocClass,
                        ..Default::default()
                    });
                }
            }

            layout_directed_graph(&mut nodes, &directed_pairs, direction, 110.0, 72.0, 120.0);
        }
        ErdNotation::Crow | ErdNotation::Barker => {
            for e in &model.entities {
                let (width, height) = measure_entity_box(e, notation, show_attributes, false);
                let vis = visible_entity_attributes(e, notation, show_attributes, false);
                nodes.push(ErdLayoutNode {
                    id: e.id.clone(),
                    kind: ErdNodeKind::Entity,
                    x: 0.0,
                    y: 0.0,
                    width,
                    height,
                    label: e.display_name.to_uppercase(),
                    entity: Some(e.clone()),
                    visible_attributes: Some(vis),
                    ..Default::default()
                });
            }
            for rel in &model.relationships {
                if notation == ErdNotation::Barker {
                    if rel.parent_id == rel.child_id {
                        continue;
                    }
                    // Barker: child above parent so crow's feet point upward ("dead crows don't fly").
                    directed_pairs.push((rel.child_id.clone(), rel.parent_id.clone()));
                    edges.push(ErdLayoutEdge {
                        id: format!("b_{}", rel.id),
                        source: rel.child_id.clone(),
                        target: rel.parent_id.clone(),
                        kind: ErdEdgeKind::Barker,
                        child_optional: Some(rel.child_optional),
                        parent_total: Some(rel.parent_total),
                        identifying: Some(rel.identifying),
                        one_to_one: Some(rel.one_to_one),
                        columns: Some(rel.columns.clone()),
                        referenced_columns: Some(rel.referenced_columns.clone()),
                        relationship: Some(rel.clone()),
                        ..Default::default()
                    });
                } else {
                    let (parent, child) = crow_end_markers(rel);
                    directed_pairs.push((rel.parent_id.clone(), rel.child_id.clone()));
                    edges.push(ErdLayoutEdge {
                        id: format!("c_{}", rel.id),
                        source: rel.parent_id.clone(),
                        target: rel.child_id.clone(),
                        kind: ErdEdgeKind::Crow,
                        parent_marker: Some(parent),
                        child_marker: Some(child),
                        identifying: Some(rel.identifying),
                        child_optional: Some(rel.child_optional),
                        parent_total: Some(rel.parent_total),
                        one_to_one: Some(rel.one_to_one),
                        columns: Some(rel.columns.clone()),
                        referenced_columns: Some(rel.referenced_columns.clone()),
                        label: Some(rel.columns.join(", ")),
                        relationship: Some(rel.clone()),
                        ..Default::default()
                    });
                }
            }
            layout_directed_graph(&mut nodes, &directed_pairs, direction, 116.0, 72.0, 120.0);
        }
    }

    let bounds = compute_bounds(&nodes);
    ErdLayoutGraph {
        notation,
        direction,
        show_attributes,
        nodes,
        edges,
        bounds,
    }
}

/// Apply live user-dragged node positions onto a layout graph before exporting SVG/PNG/HTML.
pub fn apply_positions_to_layout(layout: &ErdLayoutGraph, positions: &HashMap<String, Point>) -> ErdLayoutGraph {
    let mut out = layout.clone();
    for n in &mut out.nodes {
        if let Some(pos) = positions.get(&n.id) {
            n.x = pos.x;
            n.y = pos.y;
        }
    }
    out.bounds = compute_bounds(&out.nodes);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::erd_dot::build_erd_model;
    use crate::types::{ForeignKey, Metadata, Relation};

    fn sample_relations() -> Vec<Relation> {
        vec![
            Relation {
                name: "customers".into(),
                attributes: vec!["customer_id".into(), "name".into(), "email".into()],
                primary_key: vec!["customer_id".into()],
                foreign_keys: vec![],
                metadata: Metadata {
                    row_count: 120.0,
                    ..Default::default()
                },
                ..Default::default()
            },
            Relation {
                name: "orders".into(),
                attributes: vec!["order_id".into(), "customer_id".into(), "total".into()],
                primary_key: vec!["order_id".into()],
                foreign_keys: vec![ForeignKey {
                    attributes: vec!["customer_id".into()],
                    references: "customers".into(),
                    referenced_key: vec!["customer_id".into()],
                    ..Default::default()
                }],
                metadata: Metadata {
                    row_count: 450.0,
                    ..Default::default()
                },
                ..Default::default()
            },
            Relation {
                name: "products".into(),
                attributes: vec!["product_id".into(), "title".into()],
                primary_key: vec!["product_id".into()],
                foreign_keys: vec![],
                ..Default::default()
            },
            Relation {
                name: "order_items".into(),
                attributes: vec!["order_id".into(), "product_id".into(), "quantity".into()],
                primary_key: vec!["order_id".into(), "product_id".into()],
                foreign_keys: vec![
                    ForeignKey {
                        attributes: vec!["order_id".into()],
                        references: "orders".into(),
                        referenced_key: vec!["order_id".into()],
                        ..Default::default()
                    },
                    ForeignKey {
                        attributes: vec!["product_id".into()],
                        references: "products".into(),
                        referenced_key: vec!["product_id".into()],
                        ..Default::default()
                    },
                ],
                ..Default::default()
            },
        ]
    }

    #[test]
    fn builds_finite_layouts_for_all_notations_and_directions() {
        let model = build_erd_model(&sample_relations());
        for notation in [
            ErdNotation::Crow,
            ErdNotation::Chen,
            ErdNotation::Barker,
            ErdNotation::Uml,
        ] {
            for dir in [ErdDirection::Tb, ErdDirection::Lr] {
                for show_attrs in [true, false] {
                    let layout = build_erd_layout(&model, notation, show_attrs, dir);
                    assert!(!layout.nodes.is_empty());
                    for n in &layout.nodes {
                        assert!(n.x.is_finite() && n.y.is_finite());
                        assert!(n.width > 0.0 && n.height > 0.0);
                    }
                    assert!(layout.bounds.width > 0.0 && layout.bounds.height > 0.0);
                }
            }
        }
    }

    #[test]
    fn applies_user_dragged_positions_and_recomputes_bounds() {
        let model = build_erd_model(&sample_relations());
        let layout = build_erd_layout(&model, ErdNotation::Crow, true, ErdDirection::Tb);
        let first_id = layout.nodes[0].id.clone();
        let mut pos = HashMap::new();
        pos.insert(first_id.clone(), Point { x: 777.0, y: 555.0 });
        let moved = apply_positions_to_layout(&layout, &pos);
        assert_eq!(moved.nodes[0].x, 777.0);
        assert_eq!(moved.nodes[0].y, 555.0);
        assert!(moved.bounds.max_x >= 777.0 + moved.nodes[0].width);
    }

    #[test]
    fn uml_multiplicity_and_crow_markers() {
        assert_eq!(uml_multiplicity(true, false), "1..1");
        assert_eq!(uml_multiplicity(false, false), "0..1");
        assert_eq!(uml_multiplicity(true, true), "1..*");
        assert_eq!(uml_multiplicity(false, true), "0..*");
        let rel = ErdRelationship {
            child_optional: false,
            parent_total: false,
            one_to_one: false,
            ..Default::default()
        };
        assert_eq!(crow_end_markers(&rel), (CrowMarker::OneExact, CrowMarker::ManyOptional));
    }
}
