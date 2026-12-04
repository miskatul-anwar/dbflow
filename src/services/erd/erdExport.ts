/**
 * Bridge to the Rust ER diagram exporters (`crates/dbe2-core/src/erd_export.rs`).
 * Vector SVG, offline Interactive HTML, Mermaid (via `schema::emit_mermaid_erd`), DBML, and
 * Schema JSON are all generated in Rust. Only browser-DOM Canvas PNG rasterization stays here.
 */
import { call } from '../api/backend';
import type { ErdModel } from './erdModel';
import type { ErdLayoutGraph } from './erdLayout';

export type ErdThemeMode = 'light' | 'dark' | 'print';

/** Generate a complete standalone vector SVG in Rust for the given ER layout, model, and theme. */
export function exportErdSvg(
  layout: ErdLayoutGraph,
  model: ErdModel,
  themeMode: ErdThemeMode = 'light',
): Promise<string> {
  return call<string>('erd.exportSvg', layout, model, themeMode);
}

/** Build a self-contained offline interactive HTML viewer in Rust (renders light & dark SVGs in parallel). */
export function exportErdHtml(
  layout: ErdLayoutGraph,
  model: ErdModel,
  initialTheme: 'light' | 'dark' = 'light',
): Promise<string> {
  return call<string>('erd.exportHtml', layout, model, initialTheme);
}

/** Generate Mermaid ER diagram source (`.mmd`) in Rust via `schema::emit_mermaid_erd`. */
export function exportErdMermaid(model: ErdModel): Promise<string> {
  return call<string>('erd.exportMermaid', model);
}

/** Generate DBML source (`.dbml`, compatible with dbdiagram.io & dbdocs) in Rust. */
export function exportErdDbml(model: ErdModel): Promise<string> {
  return call<string>('erd.exportDbml', model);
}

/** Generate structured Schema + Layout JSON (`.json`) in Rust. */
export function exportErdJson(model: ErdModel, layout: ErdLayoutGraph): Promise<string> {
  return call<string>('erd.exportJson', model, layout);
}

/** Render an SVG string onto an offscreen browser canvas to produce a crisp high-DPI PNG Blob. */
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
