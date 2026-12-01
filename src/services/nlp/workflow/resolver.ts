/**
 * Hybrid resolver: keywords first, embeddings for what the keywords miss.
 * Never throws into the UI; with no embeddings it degrades to keywords only.
 *
 * All input preparation, lexical parsing, cosine scoring, threshold decisions,
 * hybrid merging, and conflict formatting run in `crates/db2e-core/src/nl/resolver.rs`.
 * TypeScript only orchestrates the async embedding provider + timeout boundary.
 */
import { engine } from '../../../engine';
import { getAnchorIndex } from './anchorIndex';
import { EmbeddingUnavailableError, type EmbeddingProvider } from './embeddingProvider';
import type { Dialect } from './lexicalResolver';

export interface Resolution {
  targets: string[];
  excluded: string[];
  plan: string[];
  addedAsDependencies: string[];
  /** For each added dependency, the requested target that needs it (decided by the engine). */
  requiredBy: Record<string, string>;
  options: { run?: boolean; dialect?: Dialect };
  confidence: 'high' | 'medium' | 'low' | 'none';
  candidates: { operation: string; score: number }[];
  source: 'lexical' | 'embedding' | 'mixed';
  message?: string;
}

/** Decision thresholds on cosine similarity. */
export interface Thresholds {
  accept: number;
  margin: number;
  floor: number;
}
/**
 * Tuned for the bundled all-MiniLM-L6-v2 model with `bun run bench:nl --sweep`: the
 * middle of a plateau where plan accuracy is 94% and all junk is rejected. Tuned and scored
 * on the same 77 cases, so expect real-world accuracy to be somewhat lower.
 */
export const DEFAULT_THRESHOLDS: Thresholds = { accept: 0.4, margin: 0.02, floor: 0.3 };

export type ResolveMode = 'hybrid' | 'lexical' | 'embedding';

export interface ResolveOptions {
  mode?: ResolveMode;
  thresholds?: Thresholds;
  /** Give up on the embedding model after this long and use keywords only. */
  embedTimeoutMs?: number;
}

/** First use loads the model, so this is generous; a hung worker must never leave the UI waiting. */
export const EMBED_TIMEOUT_MS = 20_000;

interface PreparedResolve {
  text: string;
  inputNote?: string;
  lexical: unknown;
  needEmbeddings: boolean;
  queries: string[];
  earlyResolution?: Resolution;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new EmbeddingUnavailableError('Embedding model timed out')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

const validVectors = (vs: unknown, n: number): vs is number[][] =>
  Array.isArray(vs) && vs.length === n && vs.every(v => Array.isArray(v) && v.length > 0 && v.every(x => Number.isFinite(x)));

export async function resolve(
  rawText: string,
  provider: EmbeddingProvider,
  { mode = 'hybrid', thresholds = DEFAULT_THRESHOLDS, embedTimeoutMs = EMBED_TIMEOUT_MS }: ResolveOptions = {},
): Promise<Resolution> {
  const prep = engine<PreparedResolve>(
    'nl.prepareResolve',
    typeof rawText === 'string' ? rawText : null,
    mode,
  );
  if (prep.earlyResolution) return prep.earlyResolution;

  if (!prep.needEmbeddings) {
    return engine<Resolution>('nl.finalizeResolve', prep, null, null, null, null, thresholds);
  }

  try {
    const index = await withTimeout(getAnchorIndex(provider), embedTimeoutMs);
    const vectors = await withTimeout(provider.embed(prep.queries, 'query'), embedTimeoutMs);
    if (!validVectors(vectors, prep.queries.length) || vectors[0].length !== index.vectors[0]?.length) {
      throw new EmbeddingUnavailableError('Embedding model returned unusable vectors');
    }
    return engine<Resolution>(
      'nl.finalizeResolve',
      prep,
      vectors,
      index.owners,
      index.vectors,
      null,
      thresholds,
    );
  } catch (e) {
    return engine<Resolution>(
      'nl.finalizeResolve',
      prep,
      null,
      null,
      null,
      {
        unavailable: e instanceof EmbeddingUnavailableError,
        message: (e as Error)?.message ?? String(e),
      },
      thresholds,
    );
  }
}
