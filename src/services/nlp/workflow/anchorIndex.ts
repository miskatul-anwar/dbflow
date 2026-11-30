/**
 * Embeds every anchor phrase once and keeps the vectors: in memory, and in
 * IndexedDB (best effort) keyed by provider + hash of the anchors, so a model
 * or anchor change invalidates the cache.
 *
 * Anchor hashing and cosine scoring run in `crates/db2e-core/src/nl/`.
 */
import { engine } from '../../../engine';
import { anchorCatalog } from './anchors';
import type { EmbeddingProvider } from './embeddingProvider';

export interface AnchorIndex {
  /** Parallel arrays: phrase i belongs to operation `owners[i]`. */
  owners: string[];
  vectors: number[][];
}

const memory = new Map<string, AnchorIndex>();

export function anchorsHash(): string {
  return engine<string>('nl.anchorsHash');
}

const DB = 'db2e-nl';
const STORE = 'anchors';

function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(undefined);
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        try {
          const req = fn(open.result.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      };
    } catch {
      resolve(undefined);
    }
  });
}

export async function getAnchorIndex(provider: EmbeddingProvider): Promise<AnchorIndex> {
  // Embed first so `cacheKey` reflects the model that actually answered.
  const owners: string[] = [];
  const phrases: string[] = [];
  for (const [op, a] of Object.entries(anchorCatalog())) {
    for (const p of a.phrases) {
      owners.push(op);
      phrases.push(p);
    }
  }

  const hash = anchorsHash();
  const peek = `${provider.cacheKey}|${hash}`;
  const hit = memory.get(peek);
  if (hit) return hit;
  const stored = await withStore<AnchorIndex>('readonly', s => s.get(peek));
  if (stored && stored.vectors?.length === phrases.length) {
    memory.set(peek, stored);
    return stored;
  }

  const vectors = await provider.embed(phrases, 'anchor');
  const index: AnchorIndex = { owners, vectors };
  const finalKey = `${provider.cacheKey}|${hash}`;
  memory.set(finalKey, index);
  void withStore('readwrite', s => s.put(index, finalKey));
  return index;
}

export function clearAnchorMemoryCache(): void {
  memory.clear();
}

/** Score per operation = best cosine over that operation's anchors, sorted descending. */
export function scoreOperations(query: number[], index: AnchorIndex): Array<{ operation: string; score: number }> {
  return engine<Array<{ operation: string; score: number }>>(
    'nl.scoreOperations',
    query,
    index.owners,
    index.vectors,
  );
}
