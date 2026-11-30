/** Page-side client for `embed.worker.ts`, the native desktop client, and the provider the app uses. */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../../../utils/platform';
import type { EmbedRequest, EmbedResponse } from '../../../workers/embed.worker';
import { NullProvider, type EmbeddingProvider } from './embeddingProvider';
import { LocalModelProvider, type Extractor } from './localModelProvider';

export function workerExtractor(): Extractor {
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: number[][]) => void; reject: (e: Error) => void }>();

  const failAll = (message: string) => {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
    worker?.terminate();
    worker = null;
  };

  const start = (): Worker => {
    const w = new Worker(new URL('../../../workers/embed.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<EmbedResponse>) => {
      const entry = pending.get(e.data.id);
      if (!entry) return;
      pending.delete(e.data.id);
      if ('error' in e.data) entry.reject(new Error(e.data.error));
      else entry.resolve(e.data.vectors);
    };
    w.onerror = ev => failAll(ev.message || 'embedding worker failed');
    return w;
  };

  /** A stuck worker is killed so the next request starts a fresh one. */
  const REQUEST_TIMEOUT_MS = 30_000;

  return texts =>
    new Promise((resolve, reject) => {
      try {
        worker ??= start();
        const id = nextId++;
        const timer = setTimeout(() => {
          if (pending.has(id)) failAll('embedding worker did not respond');
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, {
          resolve: v => (clearTimeout(timer), resolve(v)),
          reject: e => (clearTimeout(timer), reject(e)),
        });
        worker.postMessage({ id, texts } satisfies EmbedRequest);
      } catch (e) {
        reject(e as Error);
      }
    });
}

/** Desktop and Android: the same model run natively in Rust with Candle (`nl_embed`, multi-threaded CPU). */
export const nativeExtractor: Extractor = texts => invoke<number[][]>('nl_embed', { texts });

/**
 * The app's provider. The Tauri app (desktop and Android) uses the native model and falls back to the worker for the rest of the session if it
 * fails (for example a build made without the native weights); browsers use the worker; keywords only where neither
 * exists.
 */
export function createAppProvider(): EmbeddingProvider {
  const hasWorker = typeof Worker !== 'undefined';
  if (!inTauri()) return hasWorker ? new LocalModelProvider(workerExtractor()) : new NullProvider();

  let useNative = true;
  let worker: Extractor | null = null;
  const extract: Extractor = async texts => {
    if (useNative) {
      try {
        return await nativeExtractor(texts);
      } catch (e) {
        if (!hasWorker) throw e;
        console.warn('[nl] native embedding model unavailable, using the WebAssembly worker:', e);
        useNative = false;
      }
    }
    worker ??= workerExtractor();
    return worker(texts);
  };
  return new LocalModelProvider(extract, () => (useNative ? 'f32' : 'q8'));
}
