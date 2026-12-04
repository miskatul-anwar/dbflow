//! Publication-grade vector SVG renderer and multi-format exporter for DBE2 ER diagrams.
//! Generates exact vector symbols for all four notations (Crow's foot, Chen, Barker, UML)
//! in light, dark, or print (black-on-white paper) themes, plus offline Interactive HTML,
//! Mermaid (.mmd — delegating to `schema::emit_mermaid_erd`), DBML (.dbml), and Schema JSON (.json).

use crate::erd_dot::ErdModel;
use crate::erd_layout::{
    boundary_anchor, visible_entity_attributes, CrowMarker, ErdEdgeKind, ErdLayoutEdge, ErdLayoutGraph, ErdLayoutNode,
    ErdNodeKind, ErdNotation, Point,
};
use crate::schema::{self, BuiltSchema, Junction};
use crate::sql_types::InferredColumn;
use crate::types::{ForeignKey, Relation};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ErdThemeMode {
    #[default]
    Light,
    Dark,
    Print,
}

impl ErdThemeMode {
    pub fn parse(s: &str) -> Self {
        match s.to_ascii_lowercase().as_str() {
            "dark" => Self::Dark,
            "print" => Self::Print,
            _ => Self::Light,
        }
    }
}

struct Palette {
    bg: &'static str,
    surface: &'static str,
    header_bg: &'static str,
    header_text: &'static str,
    border: &'static str,
    divider: &'static str,
    text: &'static str,
    muted: &'static str,
    line: &'static str,
    accent: &'static str,
    pk_bg: &'static str,
    pk_text: &'static str,
    fk_bg: &'static str,
    fk_text: &'static str,
    diamond_bg: &'static str,
    oval_bg: &'static str,
    pill_bg: &'static str,
}

fn palette(mode: ErdThemeMode) -> &'static Palette {
    const LIGHT: Palette = Palette {
        bg: "#F8FAFC",
        surface: "#FFFFFF",
        header_bg: "#F1F5F9",
        header_text: "#0F172A",
        border: "#CBD5E1",
        divider: "#E2E8F0",
        text: "#1E293B",
        muted: "#64748B",
        line: "#475569",
        accent: "#0D9488",
        pk_bg: "#CCFBF1",
        pk_text: "#0F766E",
        fk_bg: "#DBEAFE",
        fk_text: "#1D4ED8",
        diamond_bg: "#F0FDFA",
        oval_bg: "#FFFFFF",
        pill_bg: "#F8FAFC",
    };
    const DARK: Palette = Palette {
        bg: "#0E1117",
        surface: "#161B22",
        header_bg: "#1F2630",
        header_text: "#F0F4F8",
        border: "#30363D",
        divider: "#262C36",
        text: "#E6EDF3",
        muted: "#8B949E",
        line: "#8B949E",
        accent: "#2DD4BF",
        pk_bg: "#115E59",
        pk_text: "#99F6E4",
        fk_bg: "#1E3A8A",
        fk_text: "#BFDBFE",
        diamond_bg: "#132A2E",
        oval_bg: "#161B22",
        pill_bg: "#0E1117",
    };
    const PRINT: Palette = Palette {
        bg: "#FFFFFF",
        surface: "#FFFFFF",
        header_bg: "#F3F4F6",
        header_text: "#000000",
        border: "#111827",
        divider: "#D1D5DB",
        text: "#111827",
        muted: "#4B5563",
        line: "#111827",
        accent: "#111827",
        pk_bg: "#E5E7EB",
        pk_text: "#000000",
        fk_bg: "#F3F4F6",
        fk_text: "#111827",
        diamond_bg: "#FFFFFF",
        oval_bg: "#FFFFFF",
        pill_bg: "#FFFFFF",
    };
    match mode {
        ErdThemeMode::Light => &LIGHT,
        ErdThemeMode::Dark => &DARK,
        ErdThemeMode::Print => &PRINT,
    }
}

pub fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn truncate(s: &str, max_chars: usize) -> String {
    let count = s.chars().count();
    if count <= max_chars {
        return s.to_string();
    }
    let keep = max_chars.saturating_sub(1).max(1);
    let mut out: String = s.chars().take(keep).collect();
    out.push('…');
    out
}

/// Format a float cleanly like JS `String(n)` (integer values omit `.0`).
fn fmt_num(v: f64) -> String {
    if (v - v.round()).abs() < 1e-9 {
        format!("{}", v.round() as i64)
    } else {
        let s = format!("{v:.4}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn crow_marker_svg(tip: Point, ux: f64, uy: f64, marker: CrowMarker, color: &str, fill_bg: &str) -> String {
    let px = -uy;
    let py = ux;
    let mut out = String::new();
    let bar = |out: &mut String, dist: f64, half: f64| {
        let bx = tip.x + ux * dist;
        let by = tip.y + uy * dist;
        out.push_str(&format!(
            "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{color}\" stroke-width=\"1.6\" stroke-linecap=\"round\"/>",
            bx - px * half,
            by - py * half,
            bx + px * half,
            by + py * half,
        ));
    };
    let circle = |out: &mut String, dist: f64, r: f64| {
        let bx = tip.x + ux * dist;
        let by = tip.y + uy * dist;
        out.push_str(&format!(
            "<circle cx=\"{bx:.1}\" cy=\"{by:.1}\" r=\"{r}\" fill=\"{fill_bg}\" stroke=\"{color}\" stroke-width=\"1.6\"/>",
        ));
    };
    let foot = |out: &mut String, fan_dist: f64, half: f64| {
        let base_x = tip.x + ux * fan_dist;
        let base_y = tip.y + uy * fan_dist;
        let left_x = tip.x + px * half;
        let left_y = tip.y + py * half;
        let right_x = tip.x - px * half;
        let right_y = tip.y - py * half;
        out.push_str(&format!(
            "<path d=\"M {base_x:.1} {base_y:.1} L {left_x:.1} {left_y:.1} M {base_x:.1} {base_y:.1} L {right_x:.1} {right_y:.1}\" stroke=\"{color}\" stroke-width=\"1.6\" fill=\"none\" stroke-linecap=\"round\"/>",
        ));
    };

    match marker {
        CrowMarker::OneExact => {
            bar(&mut out, 5.0, 6.5);
            bar(&mut out, 10.5, 6.5);
        }
        CrowMarker::OneOptional => {
            bar(&mut out, 5.0, 6.5);
            circle(&mut out, 13.0, 4.2);
        }
        CrowMarker::ManyMandatory => {
            foot(&mut out, 11.0, 6.5);
            bar(&mut out, 13.5, 6.5);
        }
        CrowMarker::ManyOptional => {
            foot(&mut out, 11.0, 6.5);
            circle(&mut out, 16.5, 4.2);
        }
    }
    out
}

fn render_edge_svg(edge: &ErdLayoutEdge, by_id: &HashMap<&str, &ErdLayoutNode>, pal: &Palette) -> String {
    let (Some(&src), Some(&tgt)) = (by_id.get(edge.source.as_str()), by_id.get(edge.target.as_str())) else {
        return String::new();
    };

    // Self-referencing loop
    if src.id == tgt.id {
        let rx = src.x + src.width;
        let ry = src.y + 22.0;
        let loop_w = 38.0;
        let loop_h = (src.height - 32.0).clamp(30.0, 54.0);
        let dash = if edge.identifying == Some(false) {
            " stroke-dasharray=\"5 4\""
        } else {
            ""
        };
        let d = format!(
            "M {} {} C {} {}, {} {}, {} {}",
            fmt_num(rx),
            fmt_num(ry),
            fmt_num(rx + loop_w),
            fmt_num(ry),
            fmt_num(rx + loop_w),
            fmt_num(ry + loop_h),
            fmt_num(rx),
            fmt_num(ry + loop_h),
        );
        return format!(
            "<g class=\"erd-edge\"><path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"1.5\"{dash}/></g>",
            pal.line
        );
    }

    let sc = Point {
        x: src.x + src.width / 2.0,
        y: src.y + src.height / 2.0,
    };
    let tc = Point {
        x: tgt.x + tgt.width / 2.0,
        y: tgt.y + tgt.height / 2.0,
    };
    let p1 = boundary_anchor(src, tc);
    let p2 = boundary_anchor(tgt, sc);
    let dx = p2.x - p1.x;
    let dy = p2.y - p1.y;
    let dist = dx.hypot(dy).max(1.0);
    let ux = dx / dist;
    let uy = dy / dist;
    let mx = (p1.x + p2.x) / 2.0;
    let my = (p1.y + p2.y) / 2.0;

    match edge.kind {
        ErdEdgeKind::ChenAttr => format!(
            "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.25\"/>",
            p1.x, p1.y, p2.x, p2.y, pal.border
        ),
        ErdEdgeKind::ChenRel => {
            let mut parts = String::new();
            if edge.total_participation == Some(true) {
                let ox = -uy * 2.4;
                let oy = ux * 2.4;
                parts.push_str(&format!(
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.5\"/>",
                    p1.x + ox,
                    p1.y + oy,
                    p2.x + ox,
                    p2.y + oy,
                    pal.line
                ));
                parts.push_str(&format!(
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.5\"/>",
                    p1.x - ox,
                    p1.y - oy,
                    p2.x - ox,
                    p2.y - oy,
                    pal.line
                ));
            } else {
                parts.push_str(&format!(
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.5\"/>",
                    p1.x, p1.y, p2.x, p2.y, pal.line
                ));
            }
            if let Some(card) = &edge.chen_cardinality {
                let lx = mx - uy * 12.0;
                let ly = my + ux * 12.0;
                parts.push_str(&format!(
                    "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"20\" height=\"18\" rx=\"4\" fill=\"{}\"/>",
                    lx - 10.0,
                    ly - 9.0,
                    pal.pill_bg
                ));
                parts.push_str(&format!(
                    "<text x=\"{lx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"11\" font-weight=\"600\" fill=\"{}\">{}</text>",
                    ly + 4.0,
                    pal.text,
                    escape_xml(card)
                ));
            }
            format!("<g class=\"erd-edge\">{parts}</g>")
        }
        ErdEdgeKind::Barker => {
            let half1_dash = if edge.child_optional == Some(true) {
                " stroke-dasharray=\"5 4\""
            } else {
                ""
            };
            let half2_dash = if edge.parent_total == Some(true) {
                ""
            } else {
                " stroke-dasharray=\"5 4\""
            };
            let mut parts = format!(
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{mx:.1}\" y2=\"{my:.1}\" stroke=\"{}\" stroke-width=\"1.6\"{half1_dash}/><line x1=\"{mx:.1}\" y1=\"{my:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.6\"{half2_dash}/>",
                p1.x, p1.y, pal.line, p2.x, p2.y, pal.line
            );
            if edge.one_to_one != Some(true) {
                let px = -uy;
                let py = ux;
                let bx = p1.x + ux * 11.0;
                let by = p1.y + uy * 11.0;
                parts.push_str(&format!(
                    "<path d=\"M {bx:.1} {by:.1} L {:.1} {:.1} M {bx:.1} {by:.1} L {:.1} {:.1}\" stroke=\"{}\" stroke-width=\"1.6\" fill=\"none\" stroke-linecap=\"round\"/>",
                    p1.x + px * 6.5,
                    p1.y + py * 6.5,
                    p1.x - px * 6.5,
                    p1.y - py * 6.5,
                    pal.line
                ));
            }
            if edge.identifying == Some(true) {
                let px = -uy;
                let py = ux;
                let bx = p1.x + ux * 15.0;
                let by = p1.y + uy * 15.0;
                parts.push_str(&format!(
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.8\" stroke-linecap=\"round\"/>",
                    bx - px * 6.5,
                    by - py * 6.5,
                    bx + px * 6.5,
                    by + py * 6.5,
                    pal.line
                ));
            }
            format!("<g class=\"erd-edge\">{parts}</g>")
        }
        ErdEdgeKind::UmlAssoc | ErdEdgeKind::UmlAssocClass => {
            let dash = if edge.kind == ErdEdgeKind::UmlAssocClass {
                " stroke-dasharray=\"5 4\""
            } else {
                ""
            };
            let mut parts = format!(
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.5\"{dash}/>",
                p1.x, p1.y, p2.x, p2.y, pal.line
            );
            let mut place_mult = |pt: Point, dir_x: f64, dir_y: f64, label: &str| {
                let lx = pt.x + dir_x * 22.0 - dir_y * 12.0;
                let ly = pt.y + dir_y * 22.0 + dir_x * 12.0;
                let w = (label.chars().count() as f64 * 7.0 + 8.0).max(26.0);
                parts.push_str(&format!(
                    "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{}\" height=\"16\" rx=\"3\" fill=\"{}\"/><text x=\"{lx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"ui-monospace, SFMono-Regular, Menlo, monospace\" font-size=\"10.5\" font-weight=\"600\" fill=\"{}\">{}</text>",
                    lx - w / 2.0,
                    ly - 8.0,
                    fmt_num(w),
                    pal.pill_bg,
                    ly + 3.5,
                    pal.text,
                    escape_xml(label)
                ));
            };
            if let Some(m) = &edge.source_mult {
                place_mult(p1, ux, uy, m);
            }
            if let Some(m) = &edge.target_mult {
                place_mult(p2, -ux, -uy, m);
            }
            if let Some(lbl) = &edge.label {
                let w = (lbl.chars().count() as f64 * 6.8 + 14.0).min(180.0);
                parts.push_str(&format!(
                    "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{w:.1}\" height=\"18\" rx=\"4\" fill=\"{}\" stroke=\"{}\" stroke-width=\"1\"/><text x=\"{mx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"10.5\" fill=\"{}\">{}</text>",
                    mx - w / 2.0,
                    my - 9.0,
                    pal.pill_bg,
                    pal.divider,
                    my + 3.5,
                    pal.muted,
                    escape_xml(&truncate(lbl, 24))
                ));
            }
            format!("<g class=\"erd-edge\">{parts}</g>")
        }
        ErdEdgeKind::Crow => {
            let dash = if edge.identifying == Some(false) {
                " stroke-dasharray=\"6 4\""
            } else {
                ""
            };
            let mut parts = format!(
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.6\"{dash}/>",
                p1.x, p1.y, p2.x, p2.y, pal.line
            );
            if let Some(m) = edge.parent_marker {
                parts.push_str(&crow_marker_svg(p1, ux, uy, m, pal.line, pal.bg));
            }
            if let Some(m) = edge.child_marker {
                parts.push_str(&crow_marker_svg(p2, -ux, -uy, m, pal.line, pal.bg));
            }
            format!("<g class=\"erd-edge\">{parts}</g>")
        }
    }
}

fn render_node_svg(node: &ErdLayoutNode, notation: ErdNotation, show_attributes: bool, pal: &Palette) -> String {
    if node.kind == ErdNodeKind::JunctionDot {
        let cx = node.x + node.width / 2.0;
        let cy = node.y + node.height / 2.0;
        return format!(
            "<circle cx=\"{}\" cy=\"{}\" r=\"3.5\" fill=\"{}\"/>",
            fmt_num(cx),
            fmt_num(cy),
            pal.line
        );
    }

    if node.kind == ErdNodeKind::Diamond {
        let cx = node.x + node.width / 2.0;
        let cy = node.y + node.height / 2.0;
        let pts = format!(
            "{},{} {},{} {},{} {},{}",
            fmt_num(cx),
            fmt_num(node.y),
            fmt_num(node.x + node.width),
            fmt_num(cy),
            fmt_num(cx),
            fmt_num(node.y + node.height),
            fmt_num(node.x),
            fmt_num(cy)
        );
        let inner = if node.is_identifying == Some(true) {
            format!(
                "<polygon points=\"{},{} {},{} {},{} {},{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"1.3\"/>",
                fmt_num(cx),
                fmt_num(node.y + 4.5),
                fmt_num(node.x + node.width - 7.0),
                fmt_num(cy),
                fmt_num(cx),
                fmt_num(node.y + node.height - 4.5),
                fmt_num(node.x + 7.0),
                fmt_num(cy),
                pal.border
            )
        } else {
            String::new()
        };
        return format!(
            "<g class=\"erd-node\"><polygon points=\"{pts}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"1.6\"/>{inner}<text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"11\" font-weight=\"600\" fill=\"{}\">{}</text></g>",
            pal.diamond_bg,
            pal.border,
            fmt_num(cx),
            fmt_num(cy + 4.0),
            pal.header_text,
            escape_xml(&truncate(&node.label, 22))
        );
    }

    if node.kind == ErdNodeKind::Attribute {
        if let Some(attr) = &node.attribute {
            let cx = node.x + node.width / 2.0;
            let cy = node.y + node.height / 2.0;
            let rx = node.width / 2.0;
            let ry = node.height / 2.0;
            let text = truncate(&attr.name, 24);
            let est_w = (text.chars().count() as f64 * 6.5).min(node.width - 20.0);
            let underline = if attr.is_pk {
                format!(
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.2\"/>",
                    cx - est_w / 2.0,
                    cy + 6.0,
                    cx + est_w / 2.0,
                    cy + 6.0,
                    pal.text
                )
            } else if attr.is_partial_key {
                format!(
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"1.2\" stroke-dasharray=\"3 2\"/>",
                    cx - est_w / 2.0,
                    cy + 6.0,
                    cx + est_w / 2.0,
                    cy + 6.0,
                    pal.text
                )
            } else {
                String::new()
            };
            let weight = if attr.is_pk { "600" } else { "400" };
            return format!(
                "<g class=\"erd-node\"><ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"1.25\"/><text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"11\" font-weight=\"{weight}\" fill=\"{}\">{}</text>{underline}</g>",
                fmt_num(cx),
                fmt_num(cy),
                fmt_num(rx),
                fmt_num(ry),
                pal.oval_bg,
                pal.border,
                fmt_num(cx),
                fmt_num(cy + 3.5),
                pal.text,
                escape_xml(&text)
            );
        }
    }

    let Some(entity) = &node.entity else {
        return String::new();
    };

    // Chen entity rectangle (double-bordered if weak)
    if notation == ErdNotation::Chen {
        let cx = node.x + node.width / 2.0;
        let cy = node.y + node.height / 2.0;
        let inner = if entity.is_weak {
            format!(
                "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"1.4\"/>",
                fmt_num(node.x + 4.0),
                fmt_num(node.y + 4.0),
                fmt_num(node.width - 8.0),
                fmt_num(node.height - 8.0),
                pal.border
            )
        } else {
            String::new()
        };
        return format!(
            "<g class=\"erd-node\"><rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"2\" fill=\"{}\" stroke=\"{}\" stroke-width=\"1.7\"/>{inner}<text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"12\" font-weight=\"700\" fill=\"{}\">{}</text></g>",
            fmt_num(node.x),
            fmt_num(node.y),
            fmt_num(node.width),
            fmt_num(node.height),
            pal.surface,
            pal.border,
            fmt_num(cx),
            fmt_num(cy + 4.0),
            pal.header_text,
            escape_xml(&truncate(&node.label, 28))
        );
    }

    // Box notations: Crow's foot, Barker, UML
    let radius = match notation {
        ErdNotation::Barker => 12,
        ErdNotation::Uml => 2,
        _ => 8,
    };
    let header_h = 40.0;
    let row_h = 26.0;
    let own_only = node.own_attributes_only.unwrap_or(false);
    let attrs = visible_entity_attributes(entity, notation, show_attributes, own_only);
    let clip_id: String = format!(
        "clip_{}",
        node.id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            })
            .collect::<String>()
    );

    let mut parts = String::new();
    parts.push_str(&format!(
        "<defs><clipPath id=\"{clip_id}\"><rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{radius}\"/></clipPath></defs>",
        fmt_num(node.x),
        fmt_num(node.y),
        fmt_num(node.width),
        fmt_num(node.height)
    ));
    parts.push_str(&format!(
        "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{radius}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"1.5\"/>",
        fmt_num(node.x),
        fmt_num(node.y),
        fmt_num(node.width),
        fmt_num(node.height),
        pal.surface,
        pal.border
    ));
    parts.push_str(&format!("<g clip-path=\"url(#{clip_id})\">"));
    parts.push_str(&format!(
        "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\"/>",
        fmt_num(node.x),
        fmt_num(node.y),
        fmt_num(node.width),
        fmt_num(header_h),
        pal.header_bg
    ));
    parts.push_str(&format!(
        "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{}\" stroke-width=\"1.2\"/>",
        fmt_num(node.x),
        fmt_num(node.y + header_h),
        fmt_num(node.x + node.width),
        fmt_num(node.y + header_h),
        pal.divider
    ));

    let title_x = if notation == ErdNotation::Uml {
        node.x + node.width / 2.0
    } else {
        node.x + 12.0
    };
    let anchor = if notation == ErdNotation::Uml {
        "middle"
    } else {
        "start"
    };
    parts.push_str(&format!(
        "<text x=\"{}\" y=\"{}\" text-anchor=\"{anchor}\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"12.5\" font-weight=\"700\" fill=\"{}\">{}</text>",
        fmt_num(title_x),
        fmt_num(node.y + 25.0),
        pal.header_text,
        escape_xml(&truncate(&node.label, 34))
    ));

    let mut y = node.y + header_h + 6.0;
    let mut drew_pk_sep = false;
    let has_pk = attrs.iter().any(|a| a.is_pk);
    let has_non_pk = attrs.iter().any(|a| !a.is_pk);

    for attr in &attrs {
        if notation == ErdNotation::Crow && has_pk && has_non_pk && !attr.is_pk && !drew_pk_sep {
            drew_pk_sep = true;
            parts.push_str(&format!(
                "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{}\" stroke-width=\"1\"/>",
                fmt_num(node.x + 8.0),
                fmt_num(y),
                fmt_num(node.x + node.width - 8.0),
                fmt_num(y),
                pal.divider
            ));
            y += 6.0;
        }
        let ty = y + 17.0;
        let weight = if attr.is_pk { "600" } else { "400" };
        match notation {
            ErdNotation::Crow => {
                let mut lx = node.x + 10.0;
                if attr.is_pk {
                    parts.push_str(&format!(
                        "<rect x=\"{}\" y=\"{}\" width=\"24\" height=\"16\" rx=\"4\" fill=\"{}\"/><text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"ui-monospace, monospace\" font-size=\"9.5\" font-weight=\"700\" fill=\"{}\">PK</text>",
                        fmt_num(lx),
                        fmt_num(y + 4.0),
                        pal.pk_bg,
                        fmt_num(lx + 12.0),
                        fmt_num(y + 15.5),
                        pal.pk_text
                    ));
                    lx += 28.0;
                }
                if attr.is_fk {
                    parts.push_str(&format!(
                        "<rect x=\"{}\" y=\"{}\" width=\"24\" height=\"16\" rx=\"4\" fill=\"{}\"/><text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"ui-monospace, monospace\" font-size=\"9.5\" font-weight=\"700\" fill=\"{}\">FK</text>",
                        fmt_num(lx),
                        fmt_num(y + 4.0),
                        pal.fk_bg,
                        fmt_num(lx + 12.0),
                        fmt_num(y + 15.5),
                        pal.fk_text
                    ));
                    lx += 28.0;
                }
                parts.push_str(&format!(
                    "<text x=\"{}\" y=\"{}\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"11.5\" font-weight=\"{weight}\" fill=\"{}\">{}</text>",
                    fmt_num(lx),
                    fmt_num(ty),
                    pal.text,
                    escape_xml(&truncate(&attr.name, 26))
                ));
                if !attr.data_type.is_empty() {
                    parts.push_str(&format!(
                        "<text x=\"{}\" y=\"{}\" text-anchor=\"end\" font-family=\"ui-monospace, SFMono-Regular, Menlo, monospace\" font-size=\"10.5\" fill=\"{}\">{}</text>",
                        fmt_num(node.x + node.width - 10.0),
                        fmt_num(ty),
                        pal.muted,
                        escape_xml(&truncate(&attr.data_type, 14))
                    ));
                }
            }
            ErdNotation::Barker => {
                let sym = if attr.is_pk {
                    "#"
                } else if attr.is_optional {
                    "o"
                } else {
                    "*"
                };
                let sym_color = if attr.is_pk { pal.accent } else { pal.muted };
                parts.push_str(&format!(
                    "<text x=\"{}\" y=\"{}\" font-family=\"ui-monospace, monospace\" font-size=\"12\" font-weight=\"700\" fill=\"{sym_color}\">{sym}</text><text x=\"{}\" y=\"{}\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"11.5\" font-weight=\"{weight}\" fill=\"{}\">{}</text>",
                    fmt_num(node.x + 14.0),
                    fmt_num(ty),
                    fmt_num(node.x + 30.0),
                    fmt_num(ty),
                    pal.text,
                    escape_xml(&truncate(&attr.name, 34))
                ));
            }
            ErdNotation::Uml | ErdNotation::Chen => {
                let mut tags = Vec::new();
                if attr.is_pk && !own_only {
                    tags.push("PK");
                }
                if attr.is_fk && !own_only {
                    tags.push("FK");
                }
                let mut line = attr.name.clone();
                if !attr.data_type.is_empty() {
                    line.push_str(" : ");
                    line.push_str(&attr.data_type);
                }
                if !tags.is_empty() {
                    line.push_str(" {");
                    line.push_str(&tags.join(", "));
                    line.push('}');
                }
                parts.push_str(&format!(
                    "<text x=\"{}\" y=\"{}\" font-family=\"ui-monospace, SFMono-Regular, Menlo, monospace\" font-size=\"11\" font-weight=\"{weight}\" fill=\"{}\">{}</text>",
                    fmt_num(node.x + 12.0),
                    fmt_num(ty),
                    pal.text,
                    escape_xml(&truncate(&line, 44))
                ));
            }
        }
        y += row_h;
    }

    parts.push_str("</g>");
    format!("<g class=\"erd-node\">{parts}</g>")
}

/// Generate a complete standalone vector SVG for the given ER layout, model, and theme.
/// Renders edges and nodes in parallel via rayon on native builds when the diagram is large.
pub fn export_erd_svg(layout: &ErdLayoutGraph, model: &ErdModel, theme_mode: ErdThemeMode) -> String {
    let pal = palette(theme_mode);
    let pad = 40.0;
    let footer_h = if model.is_standalone { 34.0 } else { 0.0 };
    let vb_x = (layout.bounds.min_x - pad).floor() as i64;
    let vb_y = (layout.bounds.min_y - pad).floor() as i64;
    let width = (layout.bounds.width + pad * 2.0).ceil() as i64;
    let height = (layout.bounds.height + pad * 2.0 + footer_h).ceil() as i64;
    let by_id: HashMap<&str, &ErdLayoutNode> = layout.nodes.iter().map(|n| (n.id.as_str(), n)).collect();

    let edges_vec: Vec<String> = if layout.edges.len() >= 24 {
        crate::par_map(&layout.edges, |e| render_edge_svg(e, &by_id, pal))
    } else {
        layout.edges.iter().map(|e| render_edge_svg(e, &by_id, pal)).collect()
    };
    let nodes_vec: Vec<String> = if layout.nodes.len() >= 24 {
        crate::par_map(&layout.nodes, |n| {
            render_node_svg(n, layout.notation, layout.show_attributes, pal)
        })
    } else {
        layout
            .nodes
            .iter()
            .map(|n| render_node_svg(n, layout.notation, layout.show_attributes, pal))
            .collect()
    };

    let edges_svg = edges_vec.join("\n  ");
    let nodes_svg = nodes_vec.join("\n  ");

    let footer = if model.is_standalone {
        format!(
            "\n  <text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-family=\"Inter, system-ui, sans-serif\" font-size=\"11\" fill=\"{}\">Standalone schema — no foreign-key relationships detected between tables</text>",
            fmt_num(vb_x as f64 + width as f64 / 2.0),
            vb_y + height - 14,
            pal.muted
        )
    } else {
        String::new()
    };

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{vb_x} {vb_y} {width} {height}\" width=\"{width}\" height=\"{height}\" role=\"img\" aria-label=\"Entity Relationship Diagram ({})\">\n\
         \x20\x20<rect x=\"{vb_x}\" y=\"{vb_y}\" width=\"{width}\" height=\"{height}\" fill=\"{}\"/>\n\
         \x20\x20<g class=\"erd-edges\">\n\
         \x20\x20{edges_svg}\n\
         \x20\x20</g>\n\
         \x20\x20<g class=\"erd-nodes\">\n\
         \x20\x20{nodes_svg}\n\
         \x20\x20</g>{footer}\n\
         </svg>",
        escape_xml(layout.notation.as_str()),
        pal.bg
    )
}

fn strip_xml_decl(s: &str) -> &str {
    let trimmed = s.trim_start();
    if let Some(rest) = trimmed.strip_prefix("<?xml") {
        if let Some(end) = rest.find("?>") {
            return rest[end + 2..].trim_start();
        }
    }
    trimmed
}

/// Build a completely self-contained, offline interactive HTML viewer for the ER diagram.
/// Renders light and dark SVGs concurrently on native builds via rayon.
pub fn export_erd_html(layout: &ErdLayoutGraph, model: &ErdModel, initial_theme: &str) -> String {
    let theme = if initial_theme.eq_ignore_ascii_case("dark") {
        "dark"
    } else {
        "light"
    };
    #[cfg(not(target_arch = "wasm32"))]
    let (light_svg, dark_svg) = rayon::join(
        || export_erd_svg(layout, model, ErdThemeMode::Light),
        || export_erd_svg(layout, model, ErdThemeMode::Dark),
    );
    #[cfg(target_arch = "wasm32")]
    let (light_svg, dark_svg) = (
        export_erd_svg(layout, model, ErdThemeMode::Light),
        export_erd_svg(layout, model, ErdThemeMode::Dark),
    );
    export_erd_html_from_svgs(&light_svg, &dark_svg, model, layout.notation, theme)
}

pub fn export_erd_html_from_svgs(
    light_svg: &str,
    dark_svg: &str,
    model: &ErdModel,
    notation: ErdNotation,
    initial_theme: &str,
) -> String {
    let theme = if initial_theme.eq_ignore_ascii_case("dark") {
        "dark"
    } else {
        "light"
    };
    let title = format!("DBE2 ER Diagram ({})", notation.as_str().to_uppercase());
    let ent_count = model.entities.len();
    let rel_count = model.relationships.len();
    let meta_summary = format!(
        "{ent_count} {} · {rel_count} {}",
        if ent_count == 1 { "entity" } else { "entities" },
        if rel_count == 1 {
            "relationship"
        } else {
            "relationships"
        },
    );

    format!(
        r#"<!DOCTYPE html>
<html lang="en" data-theme="{theme}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>{title_esc}</title>
<style>
  :root {{ --bg:#F8FAFC; --surface:#FFFFFF; --border:#CBD5E1; --text:#0F172A; --muted:#64748B; --accent:#0D9488; }}
  [data-theme="dark"] {{ --bg:#0E1117; --surface:#161B22; --border:#30363D; --text:#E6EDF3; --muted:#8B949E; --accent:#2DD4BF; }}
  * {{ box-sizing:border-box; }}
  html, body {{ margin:0; height:100%; overflow:hidden; font-family:Inter,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); }}
  header {{ height:48px; padding:0 16px; display:flex; align-items:center; justify-content:space-between; gap:12px; background:var(--surface); border-bottom:1px solid var(--border); }}
  .title {{ font-size:14px; font-weight:600; display:flex; align-items:center; gap:10px; }}
  .meta {{ font-size:12px; color:var(--muted); font-weight:400; }}
  .controls {{ display:flex; align-items:center; gap:6px; }}
  button {{ height:30px; padding:0 10px; border-radius:6px; border:1px solid var(--border); background:var(--surface); color:var(--text); font-size:12px; font-weight:500; cursor:pointer; }}
  button:hover {{ border-color:var(--accent); }}
  main {{ position:relative; width:100%; height:calc(100% - 48px); overflow:hidden; cursor:grab; }}
  main.dragging {{ cursor:grabbing; }}
  #stage {{ position:absolute; top:0; left:0; transform-origin:0 0; }}
  [data-theme="light"] .svg-dark {{ display:none; }}
  [data-theme="dark"] .svg-light {{ display:none; }}
</style>
</head>
<body>
<header>
  <div class="title">{title_esc} <span class="meta">{meta_esc}</span></div>
  <div class="controls">
    <button type="button" id="zoomOut">−</button>
    <button type="button" id="zoomReset">Fit</button>
    <button type="button" id="zoomIn">+</button>
    <button type="button" id="themeToggle">Theme</button>
  </div>
</header>
<main id="viewport">
  <div id="stage">
    <div class="svg-light">{light}</div>
    <div class="svg-dark">{dark}</div>
  </div>
</main>
<script>
(function(){{
  var vp = document.getElementById('viewport');
  var st = document.getElementById('stage');
  var scale = 1, tx = 20, ty = 20, dragging = false, sx = 0, sy = 0;
  function apply(){{ st.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')'; }}
  function fit(){{
    var svg = st.querySelector(document.documentElement.dataset.theme === 'dark' ? '.svg-dark svg' : '.svg-light svg');
    if (!svg) return;
    var w = parseFloat(svg.getAttribute('width')) || 800;
    var h = parseFloat(svg.getAttribute('height')) || 600;
    var vw = vp.clientWidth - 40, vh = vp.clientHeight - 40;
    scale = Math.min(1.25, Math.max(0.15, Math.min(vw / w, vh / h)));
    tx = (vp.clientWidth - w * scale) / 2;
    ty = (vp.clientHeight - h * scale) / 2;
    apply();
  }}
  vp.addEventListener('wheel', function(e){{
    e.preventDefault();
    var r = vp.getBoundingClientRect();
    var mx = e.clientX - r.left, my = e.clientY - r.top;
    var factor = e.deltaY < 0 ? 1.12 : 0.89;
    var next = Math.min(4, Math.max(0.1, scale * factor));
    tx = mx - (mx - tx) * (next / scale);
    ty = my - (my - ty) * (next / scale);
    scale = next;
    apply();
  }}, {{ passive: false }});
  vp.addEventListener('mousedown', function(e){{ dragging = true; sx = e.clientX - tx; sy = e.clientY - ty; vp.classList.add('dragging'); }});
  window.addEventListener('mousemove', function(e){{ if (!dragging) return; tx = e.clientX - sx; ty = e.clientY - sy; apply(); }});
  window.addEventListener('mouseup', function(){{ dragging = false; vp.classList.remove('dragging'); }});
  document.getElementById('zoomIn').onclick = function(){{ scale = Math.min(4, scale * 1.2); apply(); }};
  document.getElementById('zoomOut').onclick = function(){{ scale = Math.max(0.1, scale / 1.2); apply(); }};
  document.getElementById('zoomReset').onclick = fit;
  document.getElementById('themeToggle').onclick = function(){{
    document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  }};
  window.addEventListener('resize', fit);
  fit();
}})();
</script>
</body>
</html>"#,
        title_esc = escape_xml(&title),
        meta_esc = escape_xml(&meta_summary),
        light = strip_xml_decl(light_svg),
        dark = strip_xml_decl(dark_svg),
    )
}

fn safe_ident(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
        .collect();
    if clean.is_empty() {
        "entity".into()
    } else if clean.as_bytes()[0].is_ascii_digit() {
        format!("t_{clean}")
    } else {
        clean
    }
}

fn erd_type_to_sql(t: &str) -> String {
    match t.to_ascii_lowercase().as_str() {
        "integer" | "int" | "bigint" => "INTEGER".into(),
        "decimal" | "float" | "double" | "real" | "number" => "DECIMAL(18, 4)".into(),
        "boolean" | "bool" => "BOOLEAN".into(),
        "date" => "DATE".into(),
        "timestamp" | "datetime" => "TIMESTAMP".into(),
        _ => "VARCHAR(255)".into(),
    }
}

/// Generate clean Mermaid ER diagram source (`.mmd`) by delegating to the single
/// canonical Rust Mermaid emitter (`schema::emit_mermaid_erd`).
pub fn export_erd_mermaid(model: &ErdModel) -> String {
    let by_id: HashMap<&str, &str> = model
        .entities
        .iter()
        .map(|e| (e.id.as_str(), e.display_name.as_str()))
        .collect();

    let mut rels_by_child: HashMap<&str, Vec<ForeignKey>> = HashMap::new();
    let mut optional_fks: HashSet<String> = HashSet::new();
    for r in &model.relationships {
        let Some(&parent_name) = by_id.get(r.parent_id.as_str()) else {
            continue;
        };
        let Some(&child_name) = by_id.get(r.child_id.as_str()) else {
            continue;
        };
        if r.child_optional {
            for col in &r.columns {
                optional_fks.insert(format!("{child_name}.{col}"));
            }
        }
        rels_by_child.entry(r.child_id.as_str()).or_default().push(ForeignKey {
            attributes: r.columns.clone(),
            references: parent_name.to_string(),
            referenced_key: r.referenced_columns.clone(),
            cardinality: Some(if r.one_to_one { "1:1" } else { "N:1" }.into()),
        });
    }

    let mut relations = Vec::with_capacity(model.entities.len());
    let mut inferred_types: Vec<IndexMap<String, InferredColumn>> = Vec::with_capacity(model.entities.len());
    for e in &model.entities {
        let mut type_map = IndexMap::new();
        for a in &e.attributes {
            type_map.insert(
                a.name.clone(),
                InferredColumn {
                    sql_type: erd_type_to_sql(&a.data_type),
                    not_null: !a.is_optional,
                },
            );
        }
        inferred_types.push(type_map);
        relations.push(Relation {
            name: e.display_name.clone(),
            attributes: e.attributes.iter().map(|a| a.name.clone()).collect(),
            primary_key: e.primary_key.clone(),
            foreign_keys: rels_by_child.remove(e.id.as_str()).unwrap_or_default(),
            ..Default::default()
        });
    }

    let junctions: Vec<Junction> = model
        .junctions
        .iter()
        .map(|j| {
            let mut between = Vec::new();
            if let Some(&a) = by_id.get(j.entity_a_id.as_str()) {
                between.push(a.to_string());
            }
            if let Some(&b) = by_id.get(j.entity_b_id.as_str()) {
                between.push(b.to_string());
            }
            Junction {
                relation: j.junction_name.clone(),
                between,
            }
        })
        .collect();

    let types_lock = OnceLock::new();
    let _ = types_lock.set(inferred_types);
    let built = BuiltSchema {
        relations,
        optional_fks,
        referenced_unique: HashSet::new(),
        unplaced: Vec::new(),
        junctions,
        inferred_types: types_lock,
    };
    schema::emit_mermaid_erd(&built)
}

fn dbml_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    let mut prev_nl = false;
    for ch in s.chars() {
        match ch {
            '\\' => {
                prev_nl = false;
                out.push_str("\\\\");
            }
            '"' => {
                prev_nl = false;
                out.push_str("\\\"");
            }
            '\r' | '\n' => {
                if !prev_nl {
                    out.push(' ');
                    prev_nl = true;
                }
            }
            _ => {
                prev_nl = false;
                out.push(ch);
            }
        }
    }
    out.push('"');
    out
}

/// Generate DBML source (`.dbml`, compatible with dbdiagram.io & dbdocs).
pub fn export_erd_dbml(model: &ErdModel) -> String {
    let mut lines: Vec<String> = Vec::new();
    for e in &model.entities {
        lines.push(format!("Table {} {{", dbml_quote(&e.display_name)));
        for a in &e.attributes {
            let mut flags = Vec::new();
            if a.is_pk && e.primary_key.len() == 1 {
                flags.push("pk");
            }
            if !a.is_optional {
                flags.push("not null");
            }
            let suffix = if flags.is_empty() {
                String::new()
            } else {
                format!(" [{}]", flags.join(", "))
            };
            let dt = if a.data_type.is_empty() {
                "varchar"
            } else {
                a.data_type.as_str()
            };
            lines.push(format!("  {} {}{suffix}", dbml_quote(&a.name), safe_ident(dt)));
        }
        if e.primary_key.len() > 1 {
            let cols = e
                .primary_key
                .iter()
                .map(|c| dbml_quote(c))
                .collect::<Vec<_>>()
                .join(", ");
            lines.push("  indexes {".into());
            lines.push(format!("    ({cols}) [pk]"));
            lines.push("  }".into());
        }
        lines.push("}".into());
        lines.push(String::new());
    }
    let by_id: HashMap<&str, &str> = model
        .entities
        .iter()
        .map(|e| (e.id.as_str(), e.display_name.as_str()))
        .collect();
    for rel in &model.relationships {
        let (Some(&p), Some(&c)) = (by_id.get(rel.parent_id.as_str()), by_id.get(rel.child_id.as_str())) else {
            continue;
        };
        let op = if rel.one_to_one { "-" } else { ">" };
        let c_cols = if rel.columns.len() > 1 {
            format!(
                "({})",
                rel.columns.iter().map(|s| dbml_quote(s)).collect::<Vec<_>>().join(", ")
            )
        } else {
            dbml_quote(rel.columns.first().map(String::as_str).unwrap_or(""))
        };
        let p_cols = if rel.referenced_columns.len() > 1 {
            format!(
                "({})",
                rel.referenced_columns
                    .iter()
                    .map(|s| dbml_quote(s))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        } else {
            let first = rel
                .referenced_columns
                .first()
                .or_else(|| rel.columns.first())
                .map(String::as_str)
                .unwrap_or("");
            dbml_quote(first)
        };
        lines.push(format!(
            "Ref: {}.{} {op} {}.{}",
            dbml_quote(c),
            c_cols,
            dbml_quote(p),
            p_cols
        ));
    }
    format!("{}\n", lines.join("\n").trim())
}

/// Generate structured Schema + Layout JSON (`.json`).
pub fn export_erd_json(model: &ErdModel, layout: &ErdLayoutGraph) -> String {
    let compact_nodes: Vec<serde_json::Value> = layout
        .nodes
        .iter()
        .map(|n| {
            json!({
                "id": n.id,
                "kind": n.kind,
                "x": n.x,
                "y": n.y,
                "width": n.width,
                "height": n.height,
                "label": n.label,
            })
        })
        .collect();
    let payload = json!({
        "format": "dbe2-erd",
        "version": 1,
        "notation": layout.notation,
        "direction": layout.direction,
        "showAttributes": layout.show_attributes,
        "isStandalone": model.is_standalone,
        "entities": model.entities,
        "relationships": model.relationships,
        "junctions": model.junctions,
        "layout": {
            "bounds": layout.bounds,
            "nodes": compact_nodes,
        },
    });
    format!("{}\n", serde_json::to_string_pretty(&payload).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::erd_dot::build_erd_model;
    use crate::erd_layout::{build_erd_layout, ErdDirection};
    use crate::types::{ForeignKey, Metadata, Relation};

    fn sample_model() -> ErdModel {
        let rels = vec![
            Relation {
                name: "customers".into(),
                attributes: vec!["customer_id".into(), "name".into()],
                primary_key: vec!["customer_id".into()],
                metadata: Metadata {
                    row_count: 10.0,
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
                    row_count: 25.0,
                    ..Default::default()
                },
                ..Default::default()
            },
        ];
        build_erd_model(&rels)
    }

    #[test]
    fn exports_svg_html_mermaid_dbml_and_json() {
        let model = sample_model();
        let layout = build_erd_layout(&model, ErdNotation::Crow, true, ErdDirection::Tb);
        for mode in [ErdThemeMode::Light, ErdThemeMode::Dark, ErdThemeMode::Print] {
            let svg = export_erd_svg(&layout, &model, mode);
            assert!(svg.contains("<svg xmlns=\"http://www.w3.org/2000/svg\""));
            assert!(svg.contains("</svg>"));
        }
        let html = export_erd_html(&layout, &model, "dark");
        assert!(html.contains("<!DOCTYPE html>"));
        assert!(html.contains("data-theme=\"dark\""));

        let mmd = export_erd_mermaid(&model);
        assert!(mmd.starts_with("erDiagram\n"));
        assert!(mmd.contains("customers"));
        assert!(mmd.contains("orders"));

        let dbml = export_erd_dbml(&model);
        assert!(dbml.contains("Table \"customers\""));
        assert!(dbml.contains("Ref: \"orders\".\"customer_id\" > \"customers\".\"customer_id\""));

        let js: serde_json::Value = serde_json::from_str(&export_erd_json(&model, &layout)).unwrap();
        assert_eq!(js["format"], json!("dbe2-erd"));
        assert_eq!(js["entities"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn escapes_hostile_names_in_svg_and_html() {
        let rels = vec![Relation {
            name: "<script>alert(1)</script>".into(),
            attributes: vec!["id\" onclick=\"evil()".into(), "name & <tag>".into()],
            primary_key: vec!["id\" onclick=\"evil()".into()],
            ..Default::default()
        }];
        let model = build_erd_model(&rels);
        let layout = build_erd_layout(&model, ErdNotation::Crow, true, ErdDirection::Tb);
        let svg = export_erd_svg(&layout, &model, ErdThemeMode::Light);
        assert!(!svg.contains("<script>"));
        assert!(svg.contains("&lt;SCRIPT&gt;"));
        let html = export_erd_html(&layout, &model, "light");
        assert!(!html.contains("<script>alert(1)</script>"));
    }
}
