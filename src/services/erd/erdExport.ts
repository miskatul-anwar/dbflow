/**
 * Publication-grade vector SVG renderer and multi-format exporter for DBE2 ER diagrams.
 * Generates exact vector symbols for all four notations (Crow's foot, Chen, Barker, UML)
 * in light, dark, or print (black-on-white paper) themes, plus PNG, offline Interactive HTML,
 * Mermaid (.mmd), DBML (.dbml), Schema JSON (.json), and SQL DDL (.sql).
 */
import {
  visibleEntityAttributes,
  type CrowMarker,
  type ErdModel,
  type ErdNotation,
} from './erdModel';
import type { ErdLayoutEdge, ErdLayoutGraph, ErdLayoutNode } from './erdLayout';
import type { SQLDialect } from '../api/databaseService';

export type ErdThemeMode = 'light' | 'dark' | 'print';

interface Palette {
  bg: string;
  surface: string;
  headerBg: string;
  headerText: string;
  border: string;
  divider: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  pkBg: string;
  pkText: string;
  fkBg: string;
  fkText: string;
  diamondBg: string;
  ovalBg: string;
  pillBg: string;
}

const PALETTES: Record<ErdThemeMode, Palette> = {
  light: {
    bg: '#F8FAFC',
    surface: '#FFFFFF',
    headerBg: '#F1F5F9',
    headerText: '#0F172A',
    border: '#CBD5E1',
    divider: '#E2E8F0',
    text: '#1E293B',
    muted: '#64748B',
    line: '#475569',
    accent: '#0D9488',
    pkBg: '#CCFBF1',
    pkText: '#0F766E',
    fkBg: '#DBEAFE',
    fkText: '#1D4ED8',
    diamondBg: '#F0FDFA',
    ovalBg: '#FFFFFF',
    pillBg: '#F8FAFC',
  },
  dark: {
    bg: '#0E1117',
    surface: '#161B22',
    headerBg: '#1F2630',
    headerText: '#F0F4F8',
    border: '#30363D',
    divider: '#262C36',
    text: '#E6EDF3',
    muted: '#8B949E',
    line: '#8B949E',
    accent: '#2DD4BF',
    pkBg: '#115E59',
    pkText: '#99F6E4',
    fkBg: '#1E3A8A',
    fkText: '#BFDBFE',
    diamondBg: '#132A2E',
    ovalBg: '#161B22',
    pillBg: '#0E1117',
  },
  print: {
    bg: '#FFFFFF',
    surface: '#FFFFFF',
    headerBg: '#F3F4F6',
    headerText: '#000000',
    border: '#111827',
    divider: '#D1D5DB',
    text: '#111827',
    muted: '#4B5563',
    line: '#111827',
    accent: '#111827',
    pkBg: '#E5E7EB',
    pkText: '#000000',
    fkBg: '#F3F4F6',
    fkText: '#111827',
    diamondBg: '#FFFFFF',
    ovalBg: '#FFFFFF',
    pillBg: '#FFFFFF',
  },
};

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncate(s: string, maxChars: number): string {
  return s.length <= maxChars ? s : `${s.slice(0, Math.max(1, maxChars - 1))}…`;
}

interface Pt {
  x: number;
  y: number;
}

/** Exact ray intersection from center of `node` toward `target` onto the node's visual boundary. */
export function boundaryAnchor(node: ErdLayoutNode, target: Pt): Pt {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;
  const hw = Math.max(1, node.width / 2);
  const hh = Math.max(1, node.height / 2);
  if (Math.hypot(dx, dy) < 1e-4) return { x: cx, y: cy };

  if (node.kind === 'diamond') {
    const denom = Math.abs(dx) / hw + Math.abs(dy) / hh;
    const t = denom > 0 ? 1 / denom : 1;
    return { x: cx + dx * t, y: cy + dy * t };
  }
  if (node.kind === 'attribute' || node.kind === 'junction-dot') {
    const denom = Math.hypot(dx / hw, dy / hh);
    const t = denom > 0 ? 1 / denom : 1;
    return { x: cx + dx * t, y: cy + dy * t };
  }
  // Rectangle
  const tx = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity;
  const ty = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

/** Draw Crow's-foot IE end notation at `tip` pointing inward along unit vector `(ux, uy)` (away from node). */
function crowMarkerSvg(tip: Pt, ux: number, uy: number, marker: CrowMarker, color: string, fillBg: string): string {
  const px = -uy;
  const py = ux;
  const out: string[] = [];
  const bar = (dist: number, half = 6.5) => {
    const bx = tip.x + ux * dist;
    const by = tip.y + uy * dist;
    out.push(
      `<line x1="${(bx - px * half).toFixed(1)}" y1="${(by - py * half).toFixed(1)}" x2="${(bx + px * half).toFixed(1)}" y2="${(by + py * half).toFixed(1)}" stroke="${color}" stroke-width="1.6" stroke-linecap="round"/>`,
    );
  };
  const circle = (dist: number, r = 4.2) => {
    const bx = tip.x + ux * dist;
    const by = tip.y + uy * dist;
    out.push(
      `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${r}" fill="${fillBg}" stroke="${color}" stroke-width="1.6"/>`,
    );
  };
  const foot = (fanDist = 11, half = 6.5) => {
    const base = { x: tip.x + ux * fanDist, y: tip.y + uy * fanDist };
    const left = { x: tip.x + px * half, y: tip.y + py * half };
    const right = { x: tip.x - px * half, y: tip.y - py * half };
    out.push(
      `<path d="M ${base.x.toFixed(1)} ${base.y.toFixed(1)} L ${left.x.toFixed(1)} ${left.y.toFixed(1)} M ${base.x.toFixed(1)} ${base.y.toFixed(1)} L ${right.x.toFixed(1)} ${right.y.toFixed(1)}" stroke="${color}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
    );
  };

  switch (marker) {
    case 'one-exact':
      bar(5);
      bar(10.5);
      break;
    case 'one-optional':
      bar(5);
      circle(13);
      break;
    case 'many-mandatory':
      foot(11);
      bar(13.5);
      break;
    case 'many-optional':
    default:
      foot(11);
      circle(16.5);
      break;
  }
  return out.join('');
}

function renderEdgeSvg(edge: ErdLayoutEdge, byId: Map<string, ErdLayoutNode>, pal: Palette): string {
  const src = byId.get(edge.source);
  const tgt = byId.get(edge.target);
  if (!src || !tgt) return '';

  // Self-referencing loop
  if (src.id === tgt.id) {
    const rx = src.x + src.width;
    const ry = src.y + 22;
    const loopW = 38;
    const loopH = Math.min(54, Math.max(30, src.height - 32));
    const dash = edge.identifying === false ? ' stroke-dasharray="5 4"' : '';
    const d = `M ${rx} ${ry} C ${rx + loopW} ${ry}, ${rx + loopW} ${ry + loopH}, ${rx} ${ry + loopH}`;
    return `<g class="erd-edge"><path d="${d}" fill="none" stroke="${pal.line}" stroke-width="1.5"${dash}/></g>`;
  }

  const sc = { x: src.x + src.width / 2, y: src.y + src.height / 2 };
  const tc = { x: tgt.x + tgt.width / 2, y: tgt.y + tgt.height / 2 };
  const p1 = boundaryAnchor(src, tc);
  const p2 = boundaryAnchor(tgt, sc);
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / dist;
  const uy = dy / dist;
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;

  if (edge.kind === 'chen-attr') {
    return `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${pal.border}" stroke-width="1.25"/>`;
  }

  if (edge.kind === 'chen-rel') {
    const parts: string[] = [];
    if (edge.totalParticipation) {
      const ox = -uy * 2.4;
      const oy = ux * 2.4;
      parts.push(
        `<line x1="${(p1.x + ox).toFixed(1)}" y1="${(p1.y + oy).toFixed(1)}" x2="${(p2.x + ox).toFixed(1)}" y2="${(p2.y + oy).toFixed(1)}" stroke="${pal.line}" stroke-width="1.5"/>`,
        `<line x1="${(p1.x - ox).toFixed(1)}" y1="${(p1.y - oy).toFixed(1)}" x2="${(p2.x - ox).toFixed(1)}" y2="${(p2.y - oy).toFixed(1)}" stroke="${pal.line}" stroke-width="1.5"/>`,
      );
    } else {
      parts.push(
        `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${pal.line}" stroke-width="1.5"/>`,
      );
    }
    if (edge.chenCardinality) {
      const lx = mx - uy * 12;
      const ly = my + ux * 12;
      parts.push(
        `<rect x="${(lx - 10).toFixed(1)}" y="${(ly - 9).toFixed(1)}" width="20" height="18" rx="4" fill="${pal.pillBg}"/>`,
        `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600" fill="${pal.text}">${escapeXml(edge.chenCardinality)}</text>`,
      );
    }
    return `<g class="erd-edge">${parts.join('')}</g>`;
  }

  if (edge.kind === 'barker') {
    // Source is child, target is parent. First half solid iff !childOptional; second half solid iff parentTotal.
    const half1Dash = edge.childOptional ? ' stroke-dasharray="5 4"' : '';
    const half2Dash = edge.parentTotal ? '' : ' stroke-dasharray="5 4"';
    const parts = [
      `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}" stroke="${pal.line}" stroke-width="1.6"${half1Dash}/>`,
      `<line x1="${mx.toFixed(1)}" y1="${my.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${pal.line}" stroke-width="1.6"${half2Dash}/>`,
    ];
    // Crow's foot on child end (unless 1:1), plus UID bar if identifying
    if (!edge.oneToOne) {
      const px = -uy;
      const py = ux;
      const base = { x: p1.x + ux * 11, y: p1.y + uy * 11 };
      parts.push(
        `<path d="M ${base.x.toFixed(1)} ${base.y.toFixed(1)} L ${(p1.x + px * 6.5).toFixed(1)} ${(p1.y + py * 6.5).toFixed(1)} M ${base.x.toFixed(1)} ${base.y.toFixed(1)} L ${(p1.x - px * 6.5).toFixed(1)} ${(p1.y - py * 6.5).toFixed(1)}" stroke="${pal.line}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
      );
    }
    if (edge.identifying) {
      const px = -uy;
      const py = ux;
      const bx = p1.x + ux * 15;
      const by = p1.y + uy * 15;
      parts.push(
        `<line x1="${(bx - px * 6.5).toFixed(1)}" y1="${(by - py * 6.5).toFixed(1)}" x2="${(bx + px * 6.5).toFixed(1)}" y2="${(by + py * 6.5).toFixed(1)}" stroke="${pal.line}" stroke-width="1.8" stroke-linecap="round"/>`,
      );
    }
    return `<g class="erd-edge">${parts.join('')}</g>`;
  }

  if (edge.kind === 'uml-assoc' || edge.kind === 'uml-assoc-class') {
    const dash = edge.kind === 'uml-assoc-class' ? ' stroke-dasharray="5 4"' : '';
    const parts = [
      `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${pal.line}" stroke-width="1.5"${dash}/>`,
    ];
    const placeMult = (pt: Pt, dirX: number, dirY: number, label: string) => {
      const lx = pt.x + dirX * 22 - dirY * 12;
      const ly = pt.y + dirY * 22 + dirX * 12;
      const w = Math.max(26, label.length * 7 + 8);
      parts.push(
        `<rect x="${(lx - w / 2).toFixed(1)}" y="${(ly - 8).toFixed(1)}" width="${w}" height="16" rx="3" fill="${pal.pillBg}"/>`,
        `<text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" font-weight="600" fill="${pal.text}">${escapeXml(label)}</text>`,
      );
    };
    if (edge.sourceMult) placeMult(p1, ux, uy, edge.sourceMult);
    if (edge.targetMult) placeMult(p2, -ux, -uy, edge.targetMult);
    if (edge.label) {
      const w = Math.min(180, edge.label.length * 6.8 + 14);
      parts.push(
        `<rect x="${(mx - w / 2).toFixed(1)}" y="${(my - 9).toFixed(1)}" width="${w.toFixed(1)}" height="18" rx="4" fill="${pal.pillBg}" stroke="${pal.divider}" stroke-width="1"/>`,
        `<text x="${mx.toFixed(1)}" y="${(my + 3.5).toFixed(1)}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="10.5" fill="${pal.muted}">${escapeXml(truncate(edge.label, 24))}</text>`,
      );
    }
    return `<g class="erd-edge">${parts.join('')}</g>`;
  }

  // Crow's foot (IE)
  const dash = edge.identifying === false ? ' stroke-dasharray="6 4"' : '';
  const parts = [
    `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${pal.line}" stroke-width="1.6"${dash}/>`,
  ];
  if (edge.parentMarker) parts.push(crowMarkerSvg(p1, ux, uy, edge.parentMarker, pal.line, pal.bg));
  if (edge.childMarker) parts.push(crowMarkerSvg(p2, -ux, -uy, edge.childMarker, pal.line, pal.bg));
  return `<g class="erd-edge">${parts.join('')}</g>`;
}

function renderNodeSvg(node: ErdLayoutNode, notation: ErdNotation, showAttributes: boolean, pal: Palette): string {
  if (node.kind === 'junction-dot') {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${pal.line}"/>`;
  }

  if (node.kind === 'diamond') {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const pts = `${cx},${node.y} ${node.x + node.width},${cy} ${cx},${node.y + node.height} ${node.x},${cy}`;
    const inner = node.isIdentifying
      ? `<polygon points="${cx},${node.y + 4.5} ${node.x + node.width - 7},${cy} ${cx},${node.y + node.height - 4.5} ${node.x + 7},${cy}" fill="none" stroke="${pal.border}" stroke-width="1.3"/>`
      : '';
    return `<g class="erd-node"><polygon points="${pts}" fill="${pal.diamondBg}" stroke="${pal.border}" stroke-width="1.6"/>${inner}<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600" fill="${pal.headerText}">${escapeXml(truncate(node.label, 22))}</text></g>`;
  }

  if (node.kind === 'attribute' && node.attribute) {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const rx = node.width / 2;
    const ry = node.height / 2;
    const text = truncate(node.attribute.name, 24);
    const estW = Math.min(node.width - 20, text.length * 6.5);
    const underline = node.attribute.isPk
      ? `<line x1="${(cx - estW / 2).toFixed(1)}" y1="${(cy + 6).toFixed(1)}" x2="${(cx + estW / 2).toFixed(1)}" y2="${(cy + 6).toFixed(1)}" stroke="${pal.text}" stroke-width="1.2"/>`
      : node.attribute.isPartialKey
        ? `<line x1="${(cx - estW / 2).toFixed(1)}" y1="${(cy + 6).toFixed(1)}" x2="${(cx + estW / 2).toFixed(1)}" y2="${(cy + 6).toFixed(1)}" stroke="${pal.text}" stroke-width="1.2" stroke-dasharray="3 2"/>`
        : '';
    return `<g class="erd-node"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${pal.ovalBg}" stroke="${pal.border}" stroke-width="1.25"/><text x="${cx}" y="${cy + 3.5}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="${node.attribute.isPk ? '600' : '400'}" fill="${pal.text}">${escapeXml(text)}</text>${underline}</g>`;
  }

  const entity = node.entity;
  if (!entity) return '';

  // Chen entity rectangle (double-bordered if weak)
  if (notation === 'chen') {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const inner = entity.isWeak
      ? `<rect x="${node.x + 4}" y="${node.y + 4}" width="${node.width - 8}" height="${node.height - 8}" fill="none" stroke="${pal.border}" stroke-width="1.4"/>`
      : '';
    return `<g class="erd-node"><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="2" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1.7"/>${inner}<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="12" font-weight="700" fill="${pal.headerText}">${escapeXml(truncate(node.label, 28))}</text></g>`;
  }

  // Box notations: Crow's foot, Barker, UML
  const radius = notation === 'barker' ? 12 : notation === 'uml' ? 2 : 8;
  const headerH = 40;
  const rowH = 26;
  const attrs = visibleEntityAttributes(entity, notation, showAttributes, node.ownAttributesOnly);
  const clipId = `clip_${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const parts: string[] = [
    `<defs><clipPath id="${clipId}"><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${radius}"/></clipPath></defs>`,
    `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${radius}" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1.5"/>`,
    `<g clip-path="url(#${clipId})">`,
    `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${headerH}" fill="${pal.headerBg}"/>`,
    `<line x1="${node.x}" y1="${node.y + headerH}" x2="${node.x + node.width}" y2="${node.y + headerH}" stroke="${pal.divider}" stroke-width="1.2"/>`,
  ];

  // Header label
  const titleX = notation === 'uml' ? node.x + node.width / 2 : node.x + 12;
  const anchor = notation === 'uml' ? 'middle' : 'start';
  parts.push(
    `<text x="${titleX}" y="${node.y + 25}" text-anchor="${anchor}" font-family="Inter, system-ui, sans-serif" font-size="12.5" font-weight="700" fill="${pal.headerText}">${escapeXml(truncate(node.label, 34))}</text>`,
  );

  let y = node.y + headerH + 6;
  let drewPkSep = false;
  const hasPk = attrs.some(a => a.isPk);
  const hasNonPk = attrs.some(a => !a.isPk);

  for (const attr of attrs) {
    if (notation === 'crow' && hasPk && hasNonPk && !attr.isPk && !drewPkSep) {
      drewPkSep = true;
      parts.push(
        `<line x1="${node.x + 8}" y1="${y}" x2="${node.x + node.width - 8}" y2="${y}" stroke="${pal.divider}" stroke-width="1"/>`,
      );
      y += 6;
    }
    const ty = y + 17;
    if (notation === 'crow') {
      let lx = node.x + 10;
      if (attr.isPk) {
        parts.push(
          `<rect x="${lx}" y="${y + 4}" width="24" height="16" rx="4" fill="${pal.pkBg}"/>`,
          `<text x="${lx + 12}" y="${y + 15.5}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" font-weight="700" fill="${pal.pkText}">PK</text>`,
        );
        lx += 28;
      }
      if (attr.isFk) {
        parts.push(
          `<rect x="${lx}" y="${y + 4}" width="24" height="16" rx="4" fill="${pal.fkBg}"/>`,
          `<text x="${lx + 12}" y="${y + 15.5}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" font-weight="700" fill="${pal.fkText}">FK</text>`,
        );
        lx += 28;
      }
      parts.push(
        `<text x="${lx}" y="${ty}" font-family="Inter, system-ui, sans-serif" font-size="11.5" font-weight="${attr.isPk ? '600' : '400'}" fill="${pal.text}">${escapeXml(truncate(attr.name, 26))}</text>`,
      );
      if (attr.dataType) {
        parts.push(
          `<text x="${node.x + node.width - 10}" y="${ty}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" fill="${pal.muted}">${escapeXml(truncate(attr.dataType, 14))}</text>`,
        );
      }
    } else if (notation === 'barker') {
      const sym = attr.isPk ? '#' : attr.isOptional ? 'o' : '*';
      const symColor = attr.isPk ? pal.accent : pal.muted;
      parts.push(
        `<text x="${node.x + 14}" y="${ty}" font-family="ui-monospace, monospace" font-size="12" font-weight="700" fill="${symColor}">${sym}</text>`,
        `<text x="${node.x + 30}" y="${ty}" font-family="Inter, system-ui, sans-serif" font-size="11.5" font-weight="${attr.isPk ? '600' : '400'}" fill="${pal.text}">${escapeXml(truncate(attr.name, 34))}</text>`,
      );
    } else {
      // UML
      const tags = [attr.isPk && !node.ownAttributesOnly ? 'PK' : '', attr.isFk && !node.ownAttributesOnly ? 'FK' : '']
        .filter(Boolean)
        .join(', ');
      const line = `${attr.name}${attr.dataType ? ` : ${attr.dataType}` : ''}${tags ? ` {${tags}}` : ''}`;
      parts.push(
        `<text x="${node.x + 12}" y="${ty}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" font-weight="${attr.isPk ? '600' : '400'}" fill="${pal.text}">${escapeXml(truncate(line, 44))}</text>`,
      );
    }
    y += rowH;
  }

  parts.push('</g>');
  return `<g class="erd-node">${parts.join('')}</g>`;
}

/** Generate a complete standalone vector SVG for the given ER layout, model, and theme. */
export function exportErdSvg(layout: ErdLayoutGraph, model: ErdModel, themeMode: ErdThemeMode = 'light'): string {
  const pal = PALETTES[themeMode];
  const pad = 40;
  const footerH = model.isStandalone ? 34 : 0;
  const vbX = Math.floor(layout.bounds.minX - pad);
  const vbY = Math.floor(layout.bounds.minY - pad);
  const width = Math.ceil(layout.bounds.width + pad * 2);
  const height = Math.ceil(layout.bounds.height + pad * 2 + footerH);
  const byId = new Map(layout.nodes.map(n => [n.id, n]));

  const edgesSvg = layout.edges.map(e => renderEdgeSvg(e, byId, pal)).join('\n  ');
  const nodesSvg = layout.nodes
    .map(n => renderNodeSvg(n, layout.notation, layout.showAttributes, pal))
    .join('\n  ');

  const footer = model.isStandalone
    ? `<text x="${vbX + width / 2}" y="${vbY + height - 14}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="11" fill="${pal.muted}">Standalone schema — no foreign-key relationships detected between tables</text>`
    : '';

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Entity Relationship Diagram (${escapeXml(layout.notation)})">`,
    `  <rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="${pal.bg}"/>`,
    `  <g class="erd-edges">`,
    `  ${edgesSvg}`,
    `  </g>`,
    `  <g class="erd-nodes">`,
    `  ${nodesSvg}`,
    `  </g>`,
    footer ? `  ${footer}` : '',
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Render an SVG string onto an offscreen canvas to produce a crisp high-DPI PNG Blob. */
export async function exportErdPng(svgText: string, scale = 2): Promise<Blob> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.documentElement;
  const w = Number(svgEl.getAttribute('width')) || 1200;
  const h = Number(svgEl.getAttribute('height')) || 800;
  // Cap canvas dimensions so very large diagrams never exceed browser texture limits (~16384px).
  const safeScale = Math.min(scale, 12000 / Math.max(w, h, 1));
  const cw = Math.max(1, Math.round(w * safeScale));
  const ch = Math.max(1, Math.round(h * safeScale));

  const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode SVG for PNG export'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.scale(safeScale, safeScale);
    ctx.drawImage(img, 0, 0, w, h);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG encoding failed');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Build a completely self-contained, offline interactive HTML viewer for the ER diagram. */
export function exportErdHtml(
  lightSvg: string,
  darkSvg: string,
  model: ErdModel,
  notation: ErdNotation,
  initialTheme: 'light' | 'dark' = 'light',
): string {
  const title = `DBE2 ER Diagram (${notation.toUpperCase()})`;
  const cleanSvg = (s: string) => s.replace(/^<\?xml[^>]*\?>\s*/i, '');
  const metaSummary = `${model.entities.length} ${model.entities.length === 1 ? 'entity' : 'entities'} · ${model.relationships.length} ${model.relationships.length === 1 ? 'relationship' : 'relationships'}`;

  return `<!DOCTYPE html>
<html lang="en" data-theme="${initialTheme}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeXml(title)}</title>
<style>
  :root { --bg:#F8FAFC; --surface:#FFFFFF; --border:#CBD5E1; --text:#0F172A; --muted:#64748B; --accent:#0D9488; }
  [data-theme="dark"] { --bg:#0E1117; --surface:#161B22; --border:#30363D; --text:#E6EDF3; --muted:#8B949E; --accent:#2DD4BF; }
  * { box-sizing:border-box; }
  html, body { margin:0; height:100%; overflow:hidden; font-family:Inter,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); }
  header { height:48px; padding:0 16px; display:flex; align-items:center; justify-content:space-between; gap:12px; background:var(--surface); border-bottom:1px solid var(--border); }
  .title { font-size:14px; font-weight:600; display:flex; align-items:center; gap:10px; }
  .meta { font-size:12px; color:var(--muted); font-weight:400; }
  .controls { display:flex; align-items:center; gap:6px; }
  button { height:30px; padding:0 10px; border-radius:6px; border:1px solid var(--border); background:var(--surface); color:var(--text); font-size:12px; font-weight:500; cursor:pointer; }
  button:hover { border-color:var(--accent); }
  main { position:relative; width:100%; height:calc(100% - 48px); overflow:hidden; cursor:grab; }
  main.dragging { cursor:grabbing; }
  #stage { position:absolute; top:0; left:0; transform-origin:0 0; }
  [data-theme="light"] .svg-dark { display:none; }
  [data-theme="dark"] .svg-light { display:none; }
</style>
</head>
<body>
<header>
  <div class="title">${escapeXml(title)} <span class="meta">${escapeXml(metaSummary)}</span></div>
  <div class="controls">
    <button type="button" id="zoomOut">−</button>
    <button type="button" id="zoomReset">Fit</button>
    <button type="button" id="zoomIn">+</button>
    <button type="button" id="themeToggle">Theme</button>
  </div>
</header>
<main id="viewport">
  <div id="stage">
    <div class="svg-light">${cleanSvg(lightSvg)}</div>
    <div class="svg-dark">${cleanSvg(darkSvg)}</div>
  </div>
</main>
<script>
(function(){
  var vp = document.getElementById('viewport');
  var st = document.getElementById('stage');
  var scale = 1, tx = 20, ty = 20, dragging = false, sx = 0, sy = 0;
  function apply(){ st.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')'; }
  function fit(){
    var svg = st.querySelector(document.documentElement.dataset.theme === 'dark' ? '.svg-dark svg' : '.svg-light svg');
    if (!svg) return;
    var w = parseFloat(svg.getAttribute('width')) || 800;
    var h = parseFloat(svg.getAttribute('height')) || 600;
    var vw = vp.clientWidth - 40, vh = vp.clientHeight - 40;
    scale = Math.min(1.25, Math.max(0.15, Math.min(vw / w, vh / h)));
    tx = (vp.clientWidth - w * scale) / 2;
    ty = (vp.clientHeight - h * scale) / 2;
    apply();
  }
  vp.addEventListener('wheel', function(e){
    e.preventDefault();
    var r = vp.getBoundingClientRect();
    var mx = e.clientX - r.left, my = e.clientY - r.top;
    var factor = e.deltaY < 0 ? 1.12 : 0.89;
    var next = Math.min(4, Math.max(0.1, scale * factor));
    tx = mx - (mx - tx) * (next / scale);
    ty = my - (my - ty) * (next / scale);
    scale = next;
    apply();
  }, { passive: false });
  vp.addEventListener('mousedown', function(e){ dragging = true; sx = e.clientX - tx; sy = e.clientY - ty; vp.classList.add('dragging'); });
  window.addEventListener('mousemove', function(e){ if (!dragging) return; tx = e.clientX - sx; ty = e.clientY - sy; apply(); });
  window.addEventListener('mouseup', function(){ dragging = false; vp.classList.remove('dragging'); });
  document.getElementById('zoomIn').onclick = function(){ scale = Math.min(4, scale * 1.2); apply(); };
  document.getElementById('zoomOut').onclick = function(){ scale = Math.max(0.1, scale / 1.2); apply(); };
  document.getElementById('zoomReset').onclick = fit;
  document.getElementById('themeToggle').onclick = function(){
    document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  };
  window.addEventListener('resize', fit);
  fit();
})();
</script>
</body>
</html>`;
}

function safeIdent(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9_]/g, '_');
  return /^[0-9]/.test(clean) ? `t_${clean}` : clean || 'entity';
}

/** Generate clean Mermaid ER diagram source (`.mmd`). */
export function exportErdMermaid(model: ErdModel): string {
  const lines = ['erDiagram'];
  for (const e of model.entities) {
    lines.push(`  ${safeIdent(e.displayName)} {`);
    for (const a of e.attributes) {
      const typ = safeIdent(a.dataType || 'string');
      const keys = [a.isPk ? 'PK' : '', a.isFk ? 'FK' : ''].filter(Boolean).join(',');
      lines.push(`    ${typ} ${safeIdent(a.name)}${keys ? ` ${keys}` : ''}`);
    }
    lines.push('  }');
  }
  const byId = new Map(model.entities.map(e => [e.id, e]));
  for (const rel of model.relationships) {
    const p = byId.get(rel.parentId);
    const c = byId.get(rel.childId);
    if (!p || !c) continue;
    const left = rel.childOptional ? '|o' : '||';
    const right = rel.oneToOne ? (rel.parentTotal ? '||' : 'o|') : rel.parentTotal ? '|{' : 'o{';
    const connector = rel.identifying ? '--' : '..';
    const lbl = rel.columns.join(', ').replace(/"/g, "'");
    lines.push(`  ${safeIdent(p.displayName)} ${left}${connector}${right} ${safeIdent(c.displayName)} : "${lbl}"`);
  }
  return `${lines.join('\n')}\n`;
}

function dbmlQuote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
}

/** Generate DBML source (`.dbml`, compatible with dbdiagram.io & dbdocs). */
export function exportErdDbml(model: ErdModel): string {
  const lines: string[] = [];
  for (const e of model.entities) {
    lines.push(`Table ${dbmlQuote(e.displayName)} {`);
    for (const a of e.attributes) {
      const flags: string[] = [];
      if (a.isPk && e.primaryKey.length === 1) flags.push('pk');
      if (!a.isOptional) flags.push('not null');
      const suffix = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
      lines.push(`  ${dbmlQuote(a.name)} ${safeIdent(a.dataType || 'varchar')}${suffix}`);
    }
    if (e.primaryKey.length > 1) {
      const cols = e.primaryKey.map(dbmlQuote).join(', ');
      lines.push('  indexes {');
      lines.push(`    (${cols}) [pk]`);
      lines.push('  }');
    }
    lines.push('}');
    lines.push('');
  }
  const byId = new Map(model.entities.map(e => [e.id, e]));
  for (const rel of model.relationships) {
    const p = byId.get(rel.parentId);
    const c = byId.get(rel.childId);
    if (!p || !c) continue;
    const op = rel.oneToOne ? '-' : '>';
    const cCols = rel.columns.length > 1 ? `(${rel.columns.map(dbmlQuote).join(', ')})` : dbmlQuote(rel.columns[0]);
    const pCols =
      rel.referencedColumns.length > 1
        ? `(${rel.referencedColumns.map(dbmlQuote).join(', ')})`
        : dbmlQuote(rel.referencedColumns[0] ?? rel.columns[0]);
    lines.push(`Ref: ${dbmlQuote(c.displayName)}.${cCols} ${op} ${dbmlQuote(p.displayName)}.${pCols}`);
  }
  return `${lines.join('\n').trim()}\n`;
}

/** Generate structured Schema + Layout JSON (`.json`). */
export function exportErdJson(model: ErdModel, layout: ErdLayoutGraph): string {
  return `${JSON.stringify(
    {
      format: 'dbe2-erd',
      version: 1,
      notation: layout.notation,
      direction: layout.direction,
      showAttributes: layout.showAttributes,
      isStandalone: model.isStandalone,
      entities: model.entities,
      relationships: model.relationships,
      junctions: model.junctions,
      layout: {
        bounds: layout.bounds,
        nodes: layout.nodes.map(({ id, kind, x, y, width, height, label }) => ({ id, kind, x, y, width, height, label })),
      },
    },
    null,
    2,
  )}\n`;
}

export interface ErdSqlExportOptions {
  sqlDialect?: SQLDialect;
  sqlIncludeDropTable?: boolean;
  sqlIncludeFkIndexes?: boolean;
  sqlIncludeComments?: boolean;
}

/** Generate clean SQL DDL directly from the ER model, honoring user SQL dialect & DDL settings. */
export function exportErdSql(model: ErdModel, opts: ErdSqlExportOptions = {}): string {
  const dialect = opts.sqlDialect ?? 'sqlite';
  const includeComments = opts.sqlIncludeComments ?? true;
  const quote = (s: string) =>
    dialect === 'mysql' ? `\`${s.replace(/`/g, '``')}\`` : `"${s.replace(/"/g, '""')}"`;
  const sqlType = (t: string) => {
    switch (t.toLowerCase()) {
      case 'integer':
      case 'int':
        return 'INTEGER';
      case 'decimal':
      case 'float':
      case 'number':
        return dialect === 'sqlite' ? 'REAL' : 'DECIMAL(18, 4)';
      case 'boolean':
      case 'bool':
        return dialect === 'sqlite' ? 'INTEGER' : 'BOOLEAN';
      case 'date':
        return dialect === 'sqlite' ? 'TEXT' : 'DATE';
      case 'timestamp':
      case 'datetime':
        return dialect === 'sqlite' ? 'TEXT' : 'TIMESTAMP';
      default:
        return dialect === 'sqlite' ? 'TEXT' : 'VARCHAR(255)';
    }
  };
  const byId = new Map(model.entities.map(e => [e.id, e]));
  const relsByChild = new Map<string, typeof model.relationships>();
  for (const r of model.relationships) {
    relsByChild.set(r.childId, [...(relsByChild.get(r.childId) ?? []), r]);
  }
  const stmts: string[] = [];
  if (includeComments) {
    stmts.push(`-- DBE2 ER Schema DDL (${dialect.toUpperCase()})`);
  }
  if (opts.sqlIncludeDropTable) {
    for (const e of [...model.entities].reverse()) {
      stmts.push(`DROP TABLE IF EXISTS ${quote(e.displayName)};`);
    }
  }
  const idxStmts: string[] = [];
  for (const e of model.entities) {
    const defs: string[] = [];
    for (const a of e.attributes) {
      defs.push(`  ${quote(a.name)} ${sqlType(a.dataType)}${!a.isOptional || a.isPk ? ' NOT NULL' : ''}`);
    }
    if (e.primaryKey.length > 0) {
      defs.push(`  PRIMARY KEY (${e.primaryKey.map(quote).join(', ')})`);
    }
    for (const fk of relsByChild.get(e.id) ?? []) {
      const parent = byId.get(fk.parentId);
      if (!parent) continue;
      defs.push(
        `  FOREIGN KEY (${fk.columns.map(quote).join(', ')}) REFERENCES ${quote(parent.displayName)} (${fk.referencedColumns.map(quote).join(', ')})`,
      );
      if (opts.sqlIncludeFkIndexes) {
        const idxName = `idx_${safeIdent(e.displayName)}_${fk.columns.map(safeIdent).join('_')}`;
        idxStmts.push(
          `CREATE INDEX ${quote(idxName)} ON ${quote(e.displayName)} (${fk.columns.map(quote).join(', ')});`,
        );
      }
    }
    stmts.push(`CREATE TABLE ${quote(e.displayName)} (\n${defs.join(',\n')}\n);`);
  }
  stmts.push(...idxStmts);
  return `${stmts.join('\n\n')}\n`;
}
