/**
 * Anchor data for natural-language matching, backed by `crates/dbe2-core/src/nl/anchors.rs`.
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

let cached: Record<string, Anchor> | null = null;

/**
 * Every operation's anchor phrases and aliases. Read from the WebAssembly engine on first use: only the browser
 * build resolves requests in the interface (the apps do it in the backend).
 */
export function anchorCatalog(): Record<string, Anchor> {
  cached ??= Object.fromEntries(
    Object.entries(engine<AnchorCatalogDto>('nl.anchors').anchors).map(([op, a]) => [
      op,
      { aliases: a.aliases.map(p => new RegExp(p, 'i')), phrases: a.phrases },
    ]),
  );
  return cached;
}
