/**
 * Keyword resolver: works with no model and no network.
 * Thin binding over `crates/db2e-core/src/nl/lexical.rs`.
 */
import { engine } from '../../../engine';

export type Dialect = 'postgresql' | 'mysql' | 'sqlite' | 'ansi';

export interface LexicalResult {
  targets: string[];
  excluded: string[];
  /** Clauses with real content but no alias hit; candidates for embedding. */
  pending: string[];
  options: { run?: boolean; dialect?: Dialect };
  /** `high`: every content clause matched an alias. `medium`: only generic wording. `none`: nothing matched. */
  confidence: 'high' | 'medium' | 'none';
}

export function normalize(text: string): string {
  return engine<string>('nl.normalize', text);
}

export function splitClauses(text: string): string[] {
  return engine<string[]>('nl.splitClauses', text);
}

export function parseOptions(text: string): LexicalResult['options'] {
  return engine<LexicalResult['options']>('nl.parseOptions', text);
}

export function resolveLexical(text: string): LexicalResult {
  return engine<LexicalResult>('nl.resolveLexical', text);
}
