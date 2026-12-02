/**
 * Chen-notation ER diagram (Elmasri & Navathe) as Graphviz DOT (Rust: crates/dbe2-core/src/erd_dot.rs).
 * Names come from untrusted CSV headers: every string is escaped, node ids are generated.
 */
import { engine } from '../../engine';
import { call } from '../api/backend';

export interface ChenRelation {
  name: string;
  attributes: string[];
  primaryKey?: string[];
  foreignKeys?: Array<{ attributes: string[]; references: string; referencedKey?: string[] }>;
  /** Rows, when known: total participation (double lines) is read from them. */
  rows?: Array<Record<string, unknown>>;
}

export interface ChenOptions {
  tree?: boolean;
  attributes?: boolean;
}

/** At most ~2000 evenly spaced rows, as for the other notations. */
function sample(rows: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  const step = Math.max(1, Math.floor(rows.length / 2000));
  return step === 1 ? rows : rows.filter((_, i) => i % step === 0);
}

const wire = (r: ChenRelation) => ({ primaryKey: [], foreignKeys: [], ...r, rows: sample(r.rows) });

export function isJunction(r: ChenRelation): boolean {
  return engine('erd.isJunction', wire(r));
}

export function isWeak(r: ChenRelation): boolean {
  return engine('erd.isWeak', wire(r));
}

export function buildChenDot(relations: ChenRelation[], { attributes = true, tree = false }: ChenOptions = {}): Promise<string> {
  return call<string>('erd.chenDot', relations.map(wire), { attributes, tree });
}

export function attributeCount(relations: ChenRelation[]): number {
  return relations.reduce((n, r) => n + r.attributes.length, 0);
}
