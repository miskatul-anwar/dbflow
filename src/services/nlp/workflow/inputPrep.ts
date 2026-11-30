/**
 * Input hygiene for natural-language requests.
 * Thin binding over `crates/db2e-core/src/nl/input_prep.rs` (Unicode NFKC/NFD + `strsim::osa_distance`).
 */
import { engine } from '../../../engine';

export const MAX_INPUT_CHARS = 400;

export interface PreparedInput {
  /** Cleaned text to match against. Empty when there is nothing usable. */
  text: string;
  truncated: boolean;
  /** Words that were repaired, as [typed, corrected]. */
  corrections: Array<[string, string]>;
}

/** Optimal-string-alignment distance (insert, delete, substitute, adjacent swap), capped. */
export function editDistance(a: string, b: string, cap = 3): number {
  return engine<number>('nl.editDistance', a, b, cap);
}

/** The single vocabulary word within the allowed distance of `word`, or null if none or ambiguous. */
export function repairWord(word: string): string | null {
  return engine<string | null>('nl.repairWord', word);
}

export function prepareInput(raw: unknown): PreparedInput {
  if (typeof raw !== 'string') {
    return { text: '', truncated: false, corrections: [] };
  }
  return engine<PreparedInput>('nl.prepareInput', raw);
}
