/**
 * Bridge to the Rust ER diagram layout engine (`crates/dbe2-core/src/erd_layout.rs`).
 * All Sugiyama ranking, barycenter ordering, radial Chen attribute placement, and bounding-box
 * math runs in Rust (natively off the UI thread with rayon in Tauri, or in WASM in browser/tests).
 */
import { call } from '../api/backend';
import type {
  CrowMarker,
  ErdAttribute,
  ErdDirection,
  ErdEntity,
  ErdJunctionLink,
  ErdModel,
  ErdNotation,
  ErdRelationship,
} from './erdModel';

export type ErdNodeKind = 'entity' | 'diamond' | 'attribute' | 'junction-dot';

export interface ErdLayoutNode {
  id: string;
  kind: ErdNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  entity?: ErdEntity;
  relationship?: ErdRelationship;
  junction?: ErdJunctionLink;
  attribute?: ErdAttribute;
  ownerId?: string;
  isIdentifying?: boolean;
  /** True for UML association class boxes (only own non-FK attributes shown). */
  ownAttributesOnly?: boolean;
  /** Pre-filtered, notation-ordered attributes computed by Rust. */
  visibleAttributes?: ErdAttribute[];
}

export interface ErdLayoutEdge {
  id: string;
  source: string;
  target: string;
  kind: 'crow' | 'barker' | 'uml-assoc' | 'uml-assoc-class' | 'chen-rel' | 'chen-attr';
  label?: string;
  columns?: string[];
  referencedColumns?: string[];
  identifying?: boolean;
  childOptional?: boolean;
  parentTotal?: boolean;
  oneToOne?: boolean;
  parentMarker?: CrowMarker;
  childMarker?: CrowMarker;
  sourceMult?: string;
  targetMult?: string;
  chenCardinality?: '1' | 'N' | 'M';
  totalParticipation?: boolean;
  relationship?: ErdRelationship;
}

export interface ErdLayoutGraph {
  notation: ErdNotation;
  direction: ErdDirection;
  showAttributes: boolean;
  nodes: ErdLayoutNode[];
  edges: ErdLayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

/** Ask the Rust engine to build the complete positioned layout graph for a given ER model and notation. */
export function buildErdLayout(
  model: ErdModel,
  notation: ErdNotation,
  showAttributes: boolean,
  direction: ErdDirection = 'TB',
): Promise<ErdLayoutGraph> {
  return call<ErdLayoutGraph>('erd.layout', model, notation, showAttributes, direction);
}

/** Apply live user-dragged node positions onto a layout graph in Rust before exporting SVG/PNG/HTML. */
export function applyPositionsToLayout(
  layout: ErdLayoutGraph,
  positions: Map<string, { x: number; y: number }>,
): Promise<ErdLayoutGraph> {
  return call<ErdLayoutGraph>('erd.applyPositions', layout, Object.fromEntries(positions));
}
