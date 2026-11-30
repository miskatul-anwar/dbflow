/**
 * Embedding providers for natural-language matching.
 *
 * Vector math and deterministic fake bag-of-words vectors run in `crates/db2e-core/src/nl/resolver.rs`.
 * Only the user's command text and the static anchor phrases are ever passed to a provider.
 */
import { engine } from '../../../engine';

export type EmbedKind = 'query' | 'anchor';
export type Framing = 'classification' | 'retrieval';

export class EmbeddingUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingUnavailableError';
  }
}

export interface ProviderStatus {
  ready: boolean;
  model?: string;
  dimension?: number;
  detail?: string;
}

export interface EmbeddingProvider {
  readonly name: string;
  /** Identifies model + prompt framing; part of the anchor cache key. */
  readonly cacheKey: string;
  /** L2-normalised vectors, one per text. Throws `EmbeddingUnavailableError`. */
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
  status(): Promise<ProviderStatus>;
}

/** Task prefixes for models that expect them (not used by the bundled MiniLM, kept for swappable providers). */
export function formatInput(text: string, kind: EmbedKind, framing: Framing): string {
  if (framing === 'classification') return `task: classification | query: ${text}`;
  return kind === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}`;
}

export function l2normalize(v: number[]): number[] {
  return engine<number[]>('nl.l2Normalize', v);
}

/** Cosine similarity of two L2-normalised vectors. */
export function dot(a: number[], b: number[]): number {
  return engine<number>('nl.dot', a, b);
}

/** No model available: the resolver uses keywords only. */
export class NullProvider implements EmbeddingProvider {
  readonly name = 'none';
  readonly cacheKey = 'none';
  async embed(): Promise<number[][]> {
    throw new EmbeddingUnavailableError('Embeddings are disabled');
  }
  async status(): Promise<ProviderStatus> {
    return { ready: false, detail: 'Embeddings are disabled' };
  }
}

/** Deterministic hashed bag-of-words vectors for offline tests and evals (computed in Rust). */
export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'fake';
  readonly cacheKey = 'fake-bow';
  constructor(private readonly dim = 256) {}

  async embed(texts: string[]): Promise<number[][]> {
    return engine<number[][]>('nl.fakeEmbed', texts, this.dim);
  }
  async status(): Promise<ProviderStatus> {
    return { ready: true, model: 'fake-bow', dimension: this.dim };
  }
}
