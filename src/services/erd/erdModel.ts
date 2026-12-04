/**
 * Structured ER diagram model built by `dbe2-core` (`erd.model`).
 * Consumed directly by the interactive React ERD renderer and all export formats (SVG, PNG, HTML,
 * Mermaid, DBML, JSON, DOT) — no Graphviz WASM required for rendering.
 */
import { call } from '../api/backend';
import type { BoxRelation } from './boxNotations';

export type ErdNotation = 'crow' | 'chen' | 'barker' | 'uml';
export type ErdDirection = 'TB' | 'LR';

export interface ErdAttribute {
  name: string;
  dataType: string;
  isPk: boolean;
  isFk: boolean;
  isOptional: boolean;
  isPartialKey: boolean;
}

export interface ErdEntity {
  id: string;
  name: string;
  displayName: string;
  isWeak: boolean;
  isJunction: boolean;
  isPlainJunction: boolean;
  rowCount: number;
  attributes: ErdAttribute[];
  primaryKey: string[];
}

export interface ErdRelationship {
  id: string;
  parentId: string;
  parentName: string;
  childId: string;
  childName: string;
  columns: string[];
  referencedColumns: string[];
  childOptional: boolean;
  parentTotal: boolean;
  identifying: boolean;
  oneToOne: boolean;
  label: string;
}

export interface ErdJunctionLink {
  id: string;
  junctionId: string;
  junctionName: string;
  entityAId: string;
  entityBId: string;
  aTotal: boolean;
  bTotal: boolean;
  ownAttributes: ErdAttribute[];
}

export interface ErdModel {
  entities: ErdEntity[];
  relationships: ErdRelationship[];
  junctions: ErdJunctionLink[];
  danglingReferences: string[];
  isStandalone: boolean;
}

/** At most ~2000 evenly spaced rows, matching `erd_dot.rs`'s optionality & participation sampler. */
function sampleRows(rows: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  const step = Math.max(1, Math.floor(rows.length / 2000));
  return step === 1 ? rows : rows.filter((_, i) => i % step === 0);
}

const wireRelation = (r: BoxRelation) => ({
  primaryKey: [],
  foreignKeys: [],
  ...r,
  rows: sampleRows(r.rows),
});

/** Ask the Rust engine for the structured ER model (entities, weak/junction flags, optionality, participation). */
export async function buildErdModel(relations: BoxRelation[]): Promise<ErdModel> {
  if (!relations || relations.length === 0) {
    return { entities: [], relationships: [], junctions: [], danglingReferences: [], isStandalone: true };
  }
  return call<ErdModel>('erd.model', relations.map(wireRelation));
}

/** Helper to compute UML multiplicity string (`1..1`, `0..1`, `0..*`, `1..*`). */
export function umlMultiplicity(minOne: boolean, many: boolean): string {
  if (minOne && many) return '1..*';
  if (!minOne && many) return '0..*';
  if (minOne && !many) return '1..1';
  return '0..1';
}

export type CrowMarker = 'one-exact' | 'one-optional' | 'many-mandatory' | 'many-optional';

export function crowEndMarkers(rel: ErdRelationship): { parent: CrowMarker; child: CrowMarker } {
  const parent: CrowMarker = rel.childOptional ? 'one-optional' : 'one-exact';
  const child: CrowMarker = rel.oneToOne
    ? rel.parentTotal
      ? 'one-exact'
      : 'one-optional'
    : rel.parentTotal
      ? 'many-mandatory'
      : 'many-optional';
  return { parent, child };
}

/** Shared attribute filtering/ordering across layout, React nodes, and SVG export. */
export function visibleEntityAttributes(
  entity: ErdEntity,
  notation: ErdNotation,
  showAttributes: boolean,
  ownOnly = false,
): ErdAttribute[] {
  if (!showAttributes) return [];
  if (notation === 'barker') {
    const rank = (a: ErdAttribute) => (a.isPk ? 0 : a.isOptional ? 2 : 1);
    return entity.attributes
      .filter(a => !a.isFk)
      .slice()
      .sort((a, b) => rank(a) - rank(b));
  }
  if (notation === 'uml' && ownOnly) {
    return entity.attributes.filter(a => !a.isFk);
  }
  return entity.attributes;
}
