//! ER diagrams as Graphviz DOT, each in its standard academic notation:
//!
//! - **Chen**, as in Elmasri & Navathe: UPPERCASE entity rectangles (double for weak entities), relationship diamonds
//!   (double when identifying), attribute ovals with the key underlined (a weak entity's partial key dashed), the
//!   cardinality ratio 1 / N / M on each line, and a double line for total participation.
//! - **Barker** (Oracle CASE): soft boxes with UPPERCASE names and `#` (unique identifier), `*` (mandatory) and
//!   `o` (optional) attributes, no foreign-key columns. Each relationship line is split in two halves, solid where
//!   that end *must* take part and dashed where it *may*; a crow's foot marks the many end and a bar across it a
//!   relationship that is part of the unique identifier. Crow's feet point upward ("dead crows don't fly").
//! - **Crow's foot** (Information Engineering, as in Coronel and Hoffer): entity boxes with a PK/FK marker column,
//!   key rows separated from the others; line ends `||` exactly one, `o|` zero or one, `|<` one or many, `o<` zero
//!   or many; identifying relationships drawn solid, non-identifying ones dashed.
//! - **UML** class diagram for data models, as in Connolly & Begg: `name : type {PK}` / `{FK}`, multiplicities
//!   `1..1`, `0..1`, `0..*`, `1..*` at each end; a many-to-many table with no columns of its own becomes a direct
//!   association, one with its own columns an association class (dashed line).
//!
//! Diagrams are black on white, like the textbooks. Participation and optionality come from the data: a foreign key
//! with an empty value is optional, and a parent takes part totally when every one of its rows is referenced.
//! Every string is escaped (names come from untrusted CSV headers); node ids are generated.

use crate::types::Relation;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

// ----- Structured ER Model (consumed by the interactive React ERD renderer) ----------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdAttribute {
    pub name: String,
    pub data_type: String,
    pub is_pk: bool,
    pub is_fk: bool,
    pub is_optional: bool,
    pub is_partial_key: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdEntity {
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub is_weak: bool,
    pub is_junction: bool,
    pub is_plain_junction: bool,
    pub row_count: usize,
    pub attributes: Vec<ErdAttribute>,
    pub primary_key: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdRelationship {
    pub id: String,
    pub parent_id: String,
    pub parent_name: String,
    pub child_id: String,
    pub child_name: String,
    pub columns: Vec<String>,
    pub referenced_columns: Vec<String>,
    pub child_optional: bool,
    pub parent_total: bool,
    pub identifying: bool,
    pub one_to_one: bool,
    pub label: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdJunctionLink {
    pub id: String,
    pub junction_id: String,
    pub junction_name: String,
    pub entity_a_id: String,
    pub entity_b_id: String,
    pub a_total: bool,
    pub b_total: bool,
    pub own_attributes: Vec<ErdAttribute>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErdModel {
    pub entities: Vec<ErdEntity>,
    pub relationships: Vec<ErdRelationship>,
    pub junctions: Vec<ErdJunctionLink>,
    pub dangling_references: Vec<String>,
    pub is_standalone: bool,
    /// Small enough for "auto" to show attributes: at most 12 relations and 80 attributes.
    pub auto_show_attributes: bool,
}

/// Build the structured ER diagram model directly from normalized relations, computing weak/junction
/// status, optional columns, participation (total vs partial from row data), and identifying flags.
pub fn build_erd_model(relations: &[Relation]) -> ErdModel {
    let ids: HashMap<&String, String> = relations
        .iter()
        .enumerate()
        .map(|(i, r)| (&r.name, format!("e{i}")))
        .collect();
    let known: HashSet<&String> = relations.iter().map(|r| &r.name).collect();
    let mut entities = Vec::with_capacity(relations.len());
    for r in relations {
        let fks = fk_columns(r);
        let opt = optional_columns(r);
        let weak = is_weak(r);
        let junction = is_junction(r);
        let plain_junction = junction && r.attributes.iter().all(|a| fks.contains(a));
        let types = &r.metadata.attribute_types;
        let attributes: Vec<ErdAttribute> = keys_first(r)
            .into_iter()
            .map(|a| {
                let is_pk = r.primary_key.contains(a);
                let is_fk = fks.contains(a);
                ErdAttribute {
                    name: a.clone(),
                    data_type: types.get(a).cloned().unwrap_or_default(),
                    is_pk,
                    is_fk,
                    is_optional: opt.contains(a),
                    is_partial_key: weak && is_pk && !is_fk,
                }
            })
            .collect();
        let display_name = r
            .display_name
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&r.name)
            .to_string();
        entities.push(ErdEntity {
            id: ids[&r.name].clone(),
            name: r.name.clone(),
            display_name,
            is_weak: weak,
            is_junction: junction,
            is_plain_junction: plain_junction,
            row_count: r.row_count(),
            attributes,
            primary_key: r.primary_key.clone(),
        });
    }

    let mut relationships = Vec::new();
    let mut rel_counter = 0usize;
    for r in relations {
        let ls = links(relations, r);
        let mut per_parent: HashMap<&String, usize> = HashMap::new();
        for l in &ls {
            *per_parent.entry(&l.parent.name).or_default() += 1;
        }
        for l in ls {
            rel_counter += 1;
            let parent_key: Vec<String> = r
                .foreign_keys
                .iter()
                .find(|fk| fk.references == l.parent.name && fk.attributes == l.columns)
                .map(|fk| {
                    if fk.referenced_key.is_empty() {
                        l.parent.primary_key.clone()
                    } else {
                        fk.referenced_key.clone()
                    }
                })
                .unwrap_or_else(|| l.parent.primary_key.clone());
            let label = if per_parent[&l.parent.name] > 1 || l.parent.name == l.child.name {
                l.columns.join("_").to_uppercase()
            } else {
                "HAS".to_string()
            };
            relationships.push(ErdRelationship {
                id: format!("r{rel_counter}"),
                parent_id: ids[&l.parent.name].clone(),
                parent_name: l.parent.name.clone(),
                child_id: ids[&l.child.name].clone(),
                child_name: l.child.name.clone(),
                columns: l.columns,
                referenced_columns: parent_key,
                child_optional: l.child_optional,
                parent_total: l.parent_total,
                identifying: l.identifying,
                one_to_one: l.one_to_one,
                label,
            });
        }
    }

    let mut junctions = Vec::new();
    for (idx, r) in relations.iter().enumerate() {
        if !is_junction(r) {
            continue;
        }
        let ls = links(relations, r);
        if ls.len() < 2 {
            continue;
        }
        let (a, b) = (&ls[0], &ls[1]);
        let fks = fk_columns(r);
        let opt = optional_columns(r);
        let types = &r.metadata.attribute_types;
        let own_attributes: Vec<ErdAttribute> = r
            .attributes
            .iter()
            .filter(|col| !fks.contains(col))
            .map(|col| ErdAttribute {
                name: col.clone(),
                data_type: types.get(col).cloned().unwrap_or_default(),
                is_pk: false,
                is_fk: false,
                is_optional: opt.contains(col),
                is_partial_key: false,
            })
            .collect();
        junctions.push(ErdJunctionLink {
            id: format!("j{idx}"),
            junction_id: ids[&r.name].clone(),
            junction_name: r
                .display_name
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(&r.name)
                .to_string(),
            entity_a_id: ids[&a.parent.name].clone(),
            entity_b_id: ids[&b.parent.name].clone(),
            a_total: a.parent_total,
            b_total: b.parent_total,
            own_attributes,
        });
    }

    let dangling_references: Vec<String> = relations
        .iter()
        .flat_map(|r| {
            r.foreign_keys
                .iter()
                .filter(|f| !f.references.is_empty() && !known.contains(&f.references))
                .map(move |f| format!("{} -> {}", r.name, f.references))
        })
        .collect();
    let is_standalone = relationships.is_empty() && junctions.is_empty();
    ErdModel {
        entities,
        relationships,
        junctions,
        dangling_references,
        is_standalone,
        auto_show_attributes: relations.len() <= 12
            && relations.iter().map(|r| r.attributes.len()).sum::<usize>() <= 80,
    }
}

const FONT: &str = "Helvetica";

fn esc(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace("\r\n", " ")
        .replace(['\n', '\r'], " ")
}

fn html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace(['\n', '\r'], " ")
}

/// Text underlined by a cell border below it rather than by font underlining, which would hide underscores
/// (`customer_id` would read `customer id`). `dashed` gives the partial-key underline of a weak entity.
fn underlined(text: &str, dashed: bool) -> String {
    format!(
        "<<TABLE BORDER=\"0\" CELLBORDER=\"0\" CELLSPACING=\"0\" CELLPADDING=\"0\"><TR><TD BORDER=\"1\" SIDES=\"B\"{}>{}</TD></TR></TABLE>>",
        if dashed { " STYLE=\"dashed\"" } else { "" },
        html(text)
    )
}

pub fn is_junction(r: &Relation) -> bool {
    let fks: Vec<_> = r.foreign_keys.iter().filter(|f| !f.references.is_empty()).collect();
    if fks.len() < 2 {
        return false;
    }
    let cols: HashSet<&String> = fks.iter().flat_map(|f| f.attributes.iter()).collect();
    r.primary_key.len() >= 2 && r.primary_key.iter().all(|c| cols.contains(c))
}

pub fn is_weak(r: &Relation) -> bool {
    let cols: HashSet<&String> = r.foreign_keys.iter().flat_map(|f| f.attributes.iter()).collect();
    !is_junction(r) && r.primary_key.iter().any(|c| cols.contains(c)) && r.primary_key.iter().any(|c| !cols.contains(c))
}

pub fn attribute_count(relations: &[Relation]) -> usize {
    relations.iter().map(|r| r.attributes.len()).sum()
}

/// Rows checked for empty values and references: at most about 2000, evenly spaced.
fn sampled(n: usize) -> impl Iterator<Item = usize> {
    let step = (n / 2000).max(1);
    (0..n).step_by(step)
}

pub fn optional_columns(r: &Relation) -> HashSet<String> {
    let mut out = HashSet::new();
    for i in sampled(r.rows.len()) {
        for a in &r.attributes {
            if r.rows.get(i, a).is_empty_like() {
                out.insert(a.clone());
            }
        }
    }
    out
}

fn key_tuple(r: &Relation, row: usize, cols: &[String]) -> Option<String> {
    let mut parts = Vec::with_capacity(cols.len());
    for c in cols {
        let v = r.rows.get(row, c);
        if v.is_empty_like() {
            return None;
        }
        parts.push(v.js_string());
    }
    Some(parts.join("\u{1f}"))
}

/// True when every parent row is referenced by some child row (total participation of the parent). Unknown (no rows
/// on either side) counts as partial, the weaker claim.
fn parent_total(parent: &Relation, child: &Relation, fk_cols: &[String], parent_key: &[String]) -> bool {
    if parent.rows.is_empty() || child.rows.is_empty() || parent_key.len() != fk_cols.len() {
        return false;
    }
    let referenced: HashSet<String> = (0..child.rows.len())
        .filter_map(|i| key_tuple(child, i, fk_cols))
        .collect();
    (0..parent.rows.len())
        .filter_map(|i| key_tuple(parent, i, parent_key))
        .all(|k| referenced.contains(&k))
}

/// One foreign key, seen as a relationship between a parent (referenced) and a child (referencing) relation.
struct Link<'a> {
    parent: &'a Relation,
    child: &'a Relation,
    columns: Vec<String>,
    /// Some child row has no parent (an empty foreign-key value): the child *may* take part.
    child_optional: bool,
    /// Every parent row has at least one child: the parent *must* take part.
    parent_total: bool,
    /// The foreign key is part of the child's primary key.
    identifying: bool,
    /// The foreign key is the child's whole primary key: at most one child per parent.
    one_to_one: bool,
}

fn links<'a>(relations: &'a [Relation], child: &'a Relation) -> Vec<Link<'a>> {
    let by_name: HashMap<&String, &Relation> = relations.iter().map(|r| (&r.name, r)).collect();
    let opt = optional_columns(child);
    let pk = &child.primary_key;
    child
        .foreign_keys
        .iter()
        .filter_map(|fk| {
            let parent = *by_name.get(&fk.references)?;
            let parent_key = if fk.referenced_key.is_empty() {
                &parent.primary_key
            } else {
                &fk.referenced_key
            };
            Some(Link {
                parent,
                child,
                columns: fk.attributes.clone(),
                child_optional: fk.attributes.iter().any(|c| opt.contains(c)),
                parent_total: parent_total(parent, child, &fk.attributes, parent_key),
                identifying: fk.attributes.iter().any(|c| pk.contains(c)),
                one_to_one: !pk.is_empty()
                    && pk.len() == fk.attributes.len()
                    && pk.iter().all(|c| fk.attributes.contains(c)),
            })
        })
        .collect()
}

fn all_links(relations: &[Relation]) -> Vec<Link<'_>> {
    relations.iter().flat_map(|r| links(relations, r)).collect()
}

/// Attributes with the primary key first (the usual listing order in every notation), otherwise as in the table.
fn keys_first(r: &Relation) -> Vec<&String> {
    let (mut keys, rest): (Vec<&String>, Vec<&String>) = r.attributes.iter().partition(|a| r.primary_key.contains(a));
    keys.extend(rest);
    keys
}

fn fk_columns(r: &Relation) -> HashSet<&String> {
    r.foreign_keys.iter().flat_map(|f| f.attributes.iter()).collect()
}

fn dangling_comment(relations: &[Relation]) -> Option<String> {
    let known: HashSet<&String> = relations.iter().map(|r| &r.name).collect();
    let dangling: Vec<String> = relations
        .iter()
        .flat_map(|r| {
            r.foreign_keys
                .iter()
                .filter(|f| !f.references.is_empty() && !known.contains(&f.references))
                .map(move |f| format!("{} -> {}", r.name, f.references).replace(['\r', '\n'], " "))
        })
        .collect();
    (!dangling.is_empty()).then(|| {
        format!(
            "  // references to relations not in this diagram: {}",
            dangling.join("; ")
        )
    })
}

fn header(kind: &str, graph_attrs: &str) -> Vec<String> {
    vec![
        format!("{kind} ERD {{"),
        format!("  graph [pad=0.3, bgcolor=\"white\", fontname=\"{FONT}\", {graph_attrs}];"),
        format!("  node [fontname=\"{FONT}\", fontsize=11, color=\"black\", fontcolor=\"black\"];"),
        format!("  edge [fontname=\"{FONT}\", fontsize=11, color=\"black\", fontcolor=\"black\", penwidth=1];"),
    ]
}

fn finish(mut lines: Vec<String>, relations: &[Relation]) -> String {
    if let Some(c) = dangling_comment(relations) {
        lines.push(c);
    }
    lines.push("}".into());
    lines.join("\n")
}

// ----- Chen ------------------------------------------------------------------------------------------------------

/// A double line (total participation) or a single one.
fn participation(total: bool) -> &'static str {
    if total {
        "color=\"black:invis:black\""
    } else {
        "color=\"black\""
    }
}

pub fn build_chen_dot(relations: &[Relation], attributes: bool, tree: bool) -> String {
    let mut lines = header(
        "graph",
        if tree {
            "layout=dot, rankdir=LR, nodesep=0.3, ranksep=0.7, splines=true, forcelabels=true"
        } else {
            "overlap=false, splines=true, sep=\"+12\", esep=\"+6\", outputorder=edgesfirst, pack=true, packmode=\"node\", forcelabels=true"
        },
    );
    lines.push("  node [style=filled, fillcolor=\"white\", penwidth=1];".into());
    // Cardinality ratios sit beside each line, next to the diamond, as in Elmasri & Navathe's figures.
    lines.push("  edge [labeldistance=2.2, labelangle=35, labelfontsize=11];".into());
    let mut counter = 0usize;
    let mut next = |p: &str| {
        counter += 1;
        format!("{p}{counter}")
    };
    let mut entity_id: HashMap<&String, String> = HashMap::new();
    let entities: Vec<&Relation> = relations.iter().filter(|r| !is_junction(r)).collect();
    let junctions: Vec<&Relation> = relations.iter().filter(|r| is_junction(r)).collect();

    let attr = |lines: &mut Vec<String>, id: String, owner: &str, name: &str, key: bool, partial: bool| {
        let label = if key {
            underlined(name, partial)
        } else {
            format!("\"{}\"", esc(name))
        };
        lines.push(format!("  {id} [label={label}, shape=ellipse, fontsize=10];"));
        lines.push(format!("  {owner} -- {id} [len=1.0];"));
    };

    for e in &entities {
        let id = next("e");
        lines.push(format!(
            "  {id} [label=\"{}\", shape=box{}];",
            esc(&e.name.to_uppercase()),
            if is_weak(e) { ", peripheries=2" } else { "" }
        ));
        entity_id.insert(&e.name, id.clone());
        if attributes {
            let fks = fk_columns(e);
            let weak = is_weak(e);
            for a in e.attributes.iter().filter(|a| !fks.contains(a)) {
                let key = e.primary_key.contains(a);
                // A weak entity's own key columns form its partial key (dashed underline).
                attr(&mut lines, next("a"), &id, a, key, key && weak);
            }
        }
    }

    // One diamond per foreign key of an entity. Several keys from the same child to the same parent are told apart
    // by their columns (roles); otherwise the relationship reads PARENT HAS CHILD.
    for e in &entities {
        let ls = links(relations, e);
        let mut per_parent: HashMap<&String, usize> = HashMap::new();
        for l in &ls {
            *per_parent.entry(&l.parent.name).or_default() += 1;
        }
        for l in &ls {
            let (Some(parent), Some(child)) = (entity_id.get(&l.parent.name), entity_id.get(&l.child.name)) else {
                continue;
            };
            let name = if per_parent[&l.parent.name] > 1 || l.parent.name == l.child.name {
                l.columns.join("_").to_uppercase()
            } else {
                "HAS".to_string()
            };
            let rid = next("r");
            let identifying = is_weak(l.child) && l.identifying;
            lines.push(format!(
                "  {rid} [label=\"{}\", shape=diamond{}];",
                esc(&name),
                if identifying { ", peripheries=2" } else { "" }
            ));
            lines.push(format!(
                "  {rid} -- {parent} [taillabel=\"1\", len=1.6, {}];",
                participation(l.parent_total)
            ));
            lines.push(format!(
                "  {rid} -- {child} [taillabel=\"{}\", len=1.6, {}];",
                if l.one_to_one { "1" } else { "N" },
                participation(!l.child_optional)
            ));
        }
    }

    // A junction table is a many-to-many relationship: one diamond, M and N, and its own columns as attributes.
    for j in &junctions {
        let rid = next("r");
        lines.push(format!(
            "  {rid} [label=\"{}\", shape=diamond];",
            esc(&j.name.to_uppercase())
        ));
        for (i, l) in links(relations, j).iter().enumerate() {
            let Some(end) = entity_id.get(&l.parent.name) else {
                continue;
            };
            lines.push(format!(
                "  {rid} -- {end} [taillabel=\"{}\", len=1.6, {}];",
                if i == 0 { "M" } else { "N" },
                participation(l.parent_total)
            ));
        }
        if attributes {
            let fks = fk_columns(j);
            for a in j.attributes.iter().filter(|a| !fks.contains(a)) {
                attr(&mut lines, next("a"), &rid, a, false, false);
            }
        }
    }
    finish(lines, relations)
}

// ----- Barker -------------------------------------------------------------------------------------------------------

pub fn build_barker_dot(relations: &[Relation], attributes: bool) -> String {
    let mut lines = header(
        "digraph",
        "rankdir=TB, nodesep=0.6, ranksep=0.4, splines=line, pack=true",
    );
    lines.push("  node [shape=plaintext];".into());
    lines.push("  edge [arrowsize=0.9];".into());
    let ids: HashMap<&String, String> = relations
        .iter()
        .enumerate()
        .map(|(i, r)| (&r.name, format!("e{i}")))
        .collect();
    for r in relations {
        let fks = fk_columns(r);
        let opt = optional_columns(r);
        // Foreign keys are relationships in Barker's notation, never attributes (a UID bar shows when one is part
        // of the identifier).
        let rank = |a: &String| {
            if r.primary_key.contains(a) {
                0
            } else if opt.contains(a) {
                2
            } else {
                1
            }
        };
        let mut listed: Vec<&String> = r.attributes.iter().filter(|a| !fks.contains(a)).collect();
        listed.sort_by_key(|a| rank(a));
        let rows: String = if attributes {
            listed
                .into_iter()
                .map(|a| {
                    let mark = if r.primary_key.contains(a) {
                        "#"
                    } else if opt.contains(a) {
                        "o"
                    } else {
                        "*"
                    };
                    format!(
                        "<TR><TD ALIGN=\"RIGHT\">{mark}</TD><TD ALIGN=\"LEFT\">{}</TD></TR>",
                        html(a)
                    )
                })
                .collect()
        } else {
            String::new()
        };
        lines.push(format!(
            "  {} [label=<<TABLE STYLE=\"ROUNDED\" BORDER=\"1\" CELLBORDER=\"0\" CELLSPACING=\"0\" CELLPADDING=\"3\" BGCOLOR=\"white\" COLOR=\"black\"><TR><TD COLSPAN=\"2\" ALIGN=\"LEFT\" CELLPADDING=\"5\">{}</TD></TR>{rows}</TABLE>>];",
            ids[&r.name],
            html(&r.name.to_uppercase()),
        ));
    }
    // Each line in two halves through an invisible midpoint: the child's half (solid if every child must have a
    // parent) carries the crow's foot; the parent's half is solid if every parent must have a child. The child is
    // laid out above the parent, so crow's feet point up.
    for (n, l) in all_links(relations).iter().enumerate() {
        if l.parent.name == l.child.name {
            continue;
        }
        let mid = format!("m{n}");
        let foot = match (l.one_to_one, l.identifying) {
            (false, false) => "crow",
            (false, true) => "crowtee",
            (true, false) => "none",
            (true, true) => "tee",
        };
        lines.push(format!("  {mid} [shape=point, width=0.01, height=0.01, label=\"\"];"));
        lines.push(format!(
            "  {} -> {mid} [dir=back, arrowtail={foot}, weight=8, style={}];",
            ids[&l.child.name],
            if l.child_optional { "dashed" } else { "solid" }
        ));
        lines.push(format!(
            "  {mid} -> {} [dir=none, weight=8, style={}];",
            ids[&l.parent.name],
            if l.parent_total { "solid" } else { "dashed" }
        ));
    }
    finish(lines, relations)
}

// ----- Crow's foot (Information Engineering) -------------------------------------------------------------------------

pub fn build_crow_dot(relations: &[Relation], attributes: bool) -> String {
    let mut lines = header(
        "digraph",
        "rankdir=TB, nodesep=0.7, ranksep=0.9, splines=true, pack=true",
    );
    lines.push("  node [shape=plaintext];".into());
    lines.push("  edge [dir=both, arrowsize=1.0];".into());
    let ids: HashMap<&String, String> = relations
        .iter()
        .enumerate()
        .map(|(i, r)| (&r.name, format!("e{i}")))
        .collect();
    for r in relations {
        let fks = fk_columns(r);
        let types = &r.metadata.attribute_types;
        let row = |a: &String| {
            let mark = match (r.primary_key.contains(a), fks.contains(a)) {
                (true, true) => "PK,FK",
                (true, false) => "PK",
                (false, true) => "FK",
                (false, false) => "",
            };
            let ty_cell = types
                .get(a)
                .filter(|t| !t.is_empty())
                .map(|t| format!("<FONT POINT-SIZE=\"10\">{}</FONT>", html(t)))
                .unwrap_or_default();
            format!(
                "<TR><TD ALIGN=\"LEFT\" BORDER=\"1\" SIDES=\"R\">{mark}</TD><TD ALIGN=\"LEFT\">{}</TD><TD ALIGN=\"LEFT\">{ty_cell}</TD></TR>",
                html(a)
            )
        };
        let body = if attributes {
            let keys: String = r
                .attributes
                .iter()
                .filter(|a| r.primary_key.contains(a))
                .map(row)
                .collect();
            let rest: String = r
                .attributes
                .iter()
                .filter(|a| !r.primary_key.contains(a))
                .map(row)
                .collect();
            match (keys.is_empty(), rest.is_empty()) {
                (true, true) => String::new(),
                (false, true) => format!("<HR/>{keys}"),
                (true, false) => format!("<HR/>{rest}"),
                (false, false) => format!("<HR/>{keys}<HR/>{rest}"),
            }
        } else {
            String::new()
        };
        lines.push(format!(
            "  {} [label=<<TABLE BORDER=\"1\" CELLBORDER=\"0\" CELLSPACING=\"0\" CELLPADDING=\"4\" BGCOLOR=\"white\" COLOR=\"black\"><TR><TD COLSPAN=\"3\"><B>{}</B></TD></TR>{body}</TABLE>>];",
            ids[&r.name],
            html(&r.name.to_uppercase()),
        ));
    }
    // The symbol next to an entity gives the maximum, the one further out the minimum.
    for l in all_links(relations) {
        let at_parent = if l.child_optional { "teeodot" } else { "teetee" };
        let at_child = match (l.one_to_one, l.parent_total) {
            (false, false) => "crowodot",
            (false, true) => "crowtee",
            (true, false) => "teeodot",
            (true, true) => "teetee",
        };
        lines.push(format!(
            "  {} -> {} [arrowtail={at_parent}, arrowhead={at_child}, style={}];",
            ids[&l.parent.name],
            ids[&l.child.name],
            if l.identifying { "solid" } else { "dashed" }
        ));
    }
    finish(lines, relations)
}

// ----- UML (data modelling) --------------------------------------------------------------------------------------

fn multiplicity(min_one: bool, many: bool) -> &'static str {
    match (min_one, many) {
        (true, true) => "1..*",
        (false, true) => "0..*",
        (true, false) => "1..1",
        (false, false) => "0..1",
    }
}

pub fn build_uml_dot(relations: &[Relation], attributes: bool) -> String {
    let mut lines = header(
        "graph",
        "layout=dot, rankdir=TB, nodesep=0.8, ranksep=1.0, splines=true, pack=true",
    );
    lines.push("  node [shape=plaintext];".into());
    lines.push("  edge [labelfontsize=10, labeldistance=1.8, labelangle=25];".into());
    let ids: HashMap<&String, String> = relations
        .iter()
        .enumerate()
        .map(|(i, r)| (&r.name, format!("c{i}")))
        .collect();
    // A junction table whose columns are all foreign keys is just a many-to-many association; one with columns of its
    // own is an association class.
    let plain_junction = |r: &Relation| is_junction(r) && r.attributes.iter().all(|a| fk_columns(r).contains(a));
    let class_box = |r: &Relation, own_only: bool| {
        let pk: HashSet<&String> = r.primary_key.iter().collect();
        let fks = fk_columns(r);
        let types = &r.metadata.attribute_types;
        let rows: String = if attributes {
            keys_first(r)
                .into_iter()
                .filter(|a| !own_only || !fks.contains(a))
                .map(|a| {
                    let ty = types
                        .get(a)
                        .filter(|t| !t.is_empty())
                        .map(|t| format!(" : {}", html(t)))
                        .unwrap_or_default();
                    let tags: Vec<&str> = [
                        (pk.contains(a) && !own_only).then_some("PK"),
                        (fks.contains(a) && !own_only).then_some("FK"),
                    ]
                    .into_iter()
                    .flatten()
                    .collect();
                    let tag = if tags.is_empty() {
                        String::new()
                    } else {
                        format!(" {{{}}}", tags.join(", "))
                    };
                    format!("<TR><TD ALIGN=\"LEFT\">{}{ty}{tag}</TD></TR>", html(a))
                })
                .collect()
        } else {
            String::new()
        };
        format!(
            "  {} [label=<<TABLE BORDER=\"1\" CELLBORDER=\"0\" CELLSPACING=\"0\" CELLPADDING=\"4\" BGCOLOR=\"white\" COLOR=\"black\"><TR><TD><B>{}</B></TD></TR><HR/>{}</TABLE>>];",
            ids[&r.name],
            html(&r.name),
            if rows.is_empty() {
                "<TR><TD> </TD></TR>".to_string()
            } else {
                rows
            }
        )
    };
    for r in relations {
        if plain_junction(r) {
            continue;
        }
        lines.push(class_box(r, is_junction(r)));
    }
    for (n, r) in relations.iter().enumerate() {
        if is_junction(r) {
            let ls = links(relations, r);
            if ls.len() < 2 {
                continue;
            }
            let (a, b) = (&ls[0], &ls[1]);
            // At each end: how many of that class one instance of the other is linked to.
            let at_a = multiplicity(b.parent_total, true);
            let at_b = multiplicity(a.parent_total, true);
            if plain_junction(r) {
                lines.push(format!(
                    "  {} -- {} [taillabel=\"{at_a}\", headlabel=\"{at_b}\"];",
                    ids[&a.parent.name], ids[&b.parent.name]
                ));
            } else {
                let mid = format!("j{n}");
                lines.push(format!("  {mid} [shape=point, width=0.01, height=0.01, label=\"\"];"));
                lines.push(format!("  {} -- {mid} [taillabel=\"{at_a}\"];", ids[&a.parent.name]));
                lines.push(format!("  {mid} -- {} [headlabel=\"{at_b}\"];", ids[&b.parent.name]));
                lines.push(format!("  {mid} -- {} [style=dashed];", ids[&r.name]));
            }
            continue;
        }
        for l in links(relations, r) {
            lines.push(format!(
                "  {} -- {} [taillabel=\"{}\", headlabel=\"{}\"];",
                ids[&l.parent.name],
                ids[&l.child.name],
                multiplicity(!l.child_optional, false),
                multiplicity(l.parent_total, !l.one_to_one),
            ));
        }
    }
    finish(lines, relations)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::ForeignKey;
    use serde_json::json;

    fn rel(name: &str, cols: &[&str], pk: &[&str], fks: &[(&[&str], &str)], rows: serde_json::Value) -> Relation {
        serde_json::from_value(json!({
            "name": name,
            "attributes": cols,
            "primaryKey": pk,
            "foreignKeys": fks.iter().map(|(a, r)| ForeignKey {
                attributes: a.iter().map(|s| s.to_string()).collect(),
                references: r.to_string(),
                ..Default::default()
            }).collect::<Vec<_>>(),
            "rows": rows,
        }))
        .unwrap()
    }

    /// CUSTOMER (every customer has an order) 1 — N ORDER (customer_id may be empty); ORDER M — N PRODUCT via LINE
    /// (with qty); ITEM is weak (its key includes order_id).
    fn schema() -> Vec<Relation> {
        vec![
            rel(
                "Customer",
                &["customer_id", "name"],
                &["customer_id"],
                &[],
                json!([{"customer_id": "C1", "name": "A"}]),
            ),
            rel(
                "Order",
                &["order_id", "customer_id"],
                &["order_id"],
                &[(&["customer_id"], "Customer")],
                json!([{"order_id": 1, "customer_id": "C1"}, {"order_id": 2, "customer_id": ""}]),
            ),
            rel(
                "Product",
                &["product_id"],
                &["product_id"],
                &[],
                json!([{"product_id": "P1"}, {"product_id": "P2"}]),
            ),
            rel(
                "Line",
                &["order_id", "product_id", "qty"],
                &["order_id", "product_id"],
                &[(&["order_id"], "Order"), (&["product_id"], "Product")],
                json!([{"order_id": 1, "product_id": "P1", "qty": 2}]),
            ),
            rel(
                "Item",
                &["order_id", "item_no"],
                &["order_id", "item_no"],
                &[(&["order_id"], "Order")],
                json!([{"order_id": 1, "item_no": 1}]),
            ),
        ]
    }

    #[test]
    fn chen_follows_elmasri_navathe() {
        let dot = build_chen_dot(&schema(), true, false);
        assert!(dot.contains("label=\"CUSTOMER\", shape=box]"));
        assert!(
            dot.contains("label=\"ITEM\", shape=box, peripheries=2]"),
            "weak entity: double rectangle"
        );
        assert!(
            dot.contains("shape=diamond, peripheries=2]"),
            "identifying relationship: double diamond"
        );
        assert!(
            dot.contains("label=\"LINE\", shape=diamond]"),
            "junction is an M:N relationship"
        );
        assert!(dot.contains("taillabel=\"M\"") && dot.contains("taillabel=\"N\""));
        // Every customer is referenced: total participation (double line) on the CUSTOMER side; ORDER's FK can be
        // empty, so ORDER's side is partial.
        assert!(dot.contains("[taillabel=\"1\", len=1.6, color=\"black:invis:black\"]"));
        assert!(dot.contains("[taillabel=\"N\", len=1.6, color=\"black\"]"));
        // Keys underlined below the text, so underscores stay visible; a weak entity's partial key dashed.
        assert!(dot.contains("SIDES=\"B\">customer_id</TD>"));
        assert!(dot.contains("SIDES=\"B\" STYLE=\"dashed\">item_no</TD>"));
        assert!(!dot.contains("<U>"));
        assert!(
            !dot.contains("label=\"customer_id\", shape=ellipse"),
            "FK columns are relationships, not attributes"
        );
        assert!(
            dot.contains("label=\"qty\", shape=ellipse"),
            "junction's own column hangs off the diamond"
        );
        assert!(!dot.contains("fillcolor=\"#"), "black on white, no colour fills");
    }

    #[test]
    fn barker_splits_lines_by_optionality_and_hides_foreign_keys() {
        let dot = build_barker_dot(&schema(), true);
        assert!(dot.contains(">ORDER</TD>"));
        assert!(dot.contains("<TD ALIGN=\"RIGHT\">#</TD><TD ALIGN=\"LEFT\">order_id</TD>"));
        let order_box = dot.lines().find(|l| l.starts_with("  e1 [label=")).unwrap();
        assert!(
            !order_box.contains("customer_id"),
            "foreign keys are not attributes in Barker"
        );
        // ORDER -> CUSTOMER: an order may lack a customer (dashed child half), every customer has orders (solid half).
        let order = "e1";
        let customer = "e0";
        assert!(dot.contains(&format!(
            "{order} -> m0 [dir=back, arrowtail=crow, weight=8, style=dashed]"
        )));
        assert!(dot.contains(&format!("m0 -> {customer} [dir=none, weight=8, style=solid]")));
        // LINE's identifier includes its relationships: UID bar.
        assert!(dot.contains("arrowtail=crowtee"));
    }

    #[test]
    fn crow_foot_uses_ie_end_symbols() {
        let dot = build_crow_dot(&schema(), true);
        // CUSTOMER -> ORDER: zero or one customer per order (optional FK), one or many orders per customer.
        assert!(dot.contains("e0 -> e1 [arrowtail=teeodot, arrowhead=crowtee, style=dashed]"));
        // LINE is identified by its relationships: solid lines.
        assert!(dot.contains("e1 -> e3 [arrowtail=teetee, arrowhead=crowodot, style=solid]"));
        assert!(dot.contains(">PK,FK</TD>"));
    }

    #[test]
    fn uml_uses_connolly_begg_multiplicities_and_association_classes() {
        let dot = build_uml_dot(&schema(), true);
        assert!(dot.contains("customer_id : ") || dot.contains("customer_id {PK}"));
        assert!(dot.contains("{PK}") && dot.contains("{FK}"));
        assert!(dot.contains("taillabel=\"0..1\", headlabel=\"1..*\""), "{dot}");
        // LINE has its own column: an association class on a dashed line.
        assert!(dot.contains("[style=dashed]"));
        assert!(dot.contains(">qty"));
        assert!(!dot.contains("+ "), "no programming visibility markers in a data model");
    }

    #[test]
    fn plain_junction_is_a_direct_association_in_uml() {
        let mut s = schema();
        s[3] = rel(
            "Line",
            &["order_id", "product_id"],
            &["order_id", "product_id"],
            &[(&["order_id"], "Order"), (&["product_id"], "Product")],
            json!([]),
        );
        let dot = build_uml_dot(&s, true);
        assert!(!dot.contains(">Line<"));
        assert!(
            dot.contains("c1 -- c2 [taillabel=\"0..*\", headlabel=\"0..*\"]"),
            "{dot}"
        );
    }

    #[test]
    fn hostile_names_are_escaped() {
        let s = vec![rel("a\"b<script>", &["x\ny", "<B>"], &["x\ny"], &[], json!([]))];
        for dot in [
            build_chen_dot(&s, true, false),
            build_barker_dot(&s, true),
            build_crow_dot(&s, true),
            build_uml_dot(&s, true),
        ] {
            assert!(!dot.contains("<script>"));
            assert!(!dot.contains("\n<B>"));
            assert!(!dot.contains("a\"b"));
        }
    }

    #[test]
    fn crow_foot_omits_empty_font_tags_when_attribute_types_are_missing() {
        // Relations with empty attribute_types (e.g. 1NF child tables) must never emit
        // `<FONT POINT-SIZE="10"></FONT>`, which causes Graphviz to drop the node box.
        let s = vec![
            rel(
                "Parent",
                &["id", "title"],
                &["id"],
                &[],
                json!([{"id": "1", "title": "A"}]),
            ),
            rel(
                "Child",
                &["id", "tag"],
                &["id", "tag"],
                &[(&["id"], "Parent")],
                json!([{"id": "1", "tag": "x"}]),
            ),
        ];
        let dot = build_crow_dot(&s, true);
        assert!(!dot.contains("<FONT POINT-SIZE=\"10\"></FONT>"));
        assert!(dot.contains("<B>CHILD</B>"));
    }
}
