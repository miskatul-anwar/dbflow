/**
 * Structured ER diagram model built by `dbe2-core` (`erd.model`).
 * Consumed directly by the interactive React ERD renderer and all export formats (SVG, PNG, HTML,
 * Mermaid, DBML, JSON, DOT) — all layout and export generation runs in Rust.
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
  /** The engine's answer for the "auto" attribute setting. */
  autoShowAttributes: boolean;
}

export type CrowMarker = 'one-exact' | 'one-optional' | 'many-mandatory' | 'many-optional';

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
    return { entities: [], relationships: [], junctions: [], danglingReferences: [], isStandalone: true, autoShowAttributes: true };
  }
  return call<ErdModel>('erd.model', relations.map(wireRelation));
}

/** Compute UML multiplicity string (`1..1`, `0..1`, `0..*`, `1..*`) via the Rust engine. */
export function umlMultiplicity(minOne: boolean, many: boolean): Promise<string> {
  return call<string>('erd.umlMultiplicity', minOne, many);
}

/** Compute Crow's-foot IE end markers via the Rust engine. */
export function crowEndMarkers(rel: ErdRelationship): Promise<{ parent: CrowMarker; child: CrowMarker }> {
  return call<{ parent: CrowMarker; child: CrowMarker }>('erd.crowEndMarkers', rel);
}
