/**
 * Anchor data for natural-language matching, backed by `crates/db2e-core/src/nl/anchors.rs`.
 */
import { engine } from '../../../engine';

export interface Anchor {
  aliases: RegExp[];
  phrases: string[];
}

interface AnchorCatalogDto {
  anchors: Record<string, { aliases: string[]; phrases: string[] }>;
  weakAliases: Array<{ operation: string; pattern: string }>;
  negation: string;
  runWords: string;
  trailingNegation: string;
  allStepsPatterns: string[];
  hash: string;
}

const catalog = engine<AnchorCatalogDto>('nl.anchors');

export const ANCHORS: Record<string, Anchor> = Object.fromEntries(
  Object.entries(catalog.anchors).map(([op, a]) => [
    op,
    {
      aliases: a.aliases.map(p => new RegExp(p, 'i')),
      phrases: a.phrases,
    },
  ]),
);

/** Weaker, generic wording used only when a clause has no specific alias hit. */
export const WEAK_ALIASES: Array<{ operation: string; pattern: RegExp }> = catalog.weakAliases.map(w => ({
  operation: w.operation,
  pattern: new RegExp(w.pattern, 'i'),
}));

export const NEGATION = new RegExp(catalog.negation, 'i');
export const RUN_WORDS = new RegExp(catalog.runWords, 'i');
/** Negation after the operation: "sql is not needed", "skip nothing but erd is unnecessary". */
export const TRAILING_NEGATION = new RegExp(catalog.trailingNegation);

export const ALL_STEPS_PATTERNS: RegExp[] = catalog.allStepsPatterns.map(p => new RegExp(p, 'i'));
