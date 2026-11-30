/**
 * Where a natural-language request is resolved.
 *
 * Desktop and Android: entirely in the Tauri backend (`nl_resolve`: keywords, native MiniLM embeddings, scoring,
 * thresholds and the plan, in `db2e_core::nl::service`); the WebView sends the sentence and shows the plan.
 *
 * Browser build (and tests, evals): the WebAssembly engine is the stand-in backend, and the model runs in a Web
 * Worker it cannot call, so `resolve()` in `resolver.ts` hands the vectors from one to the other. It passes data
 * only; every decision is still made by the engine.
 */
import { invoke } from '@tauri-apps/api/core';
import { resolve, type ResolveMode, type Resolution } from './resolver';
import { NullProvider, type EmbeddingProvider } from './embeddingProvider';

export interface NlBackend {
  resolve(text: string, mode?: ResolveMode): Promise<Resolution>;
  /** Loads the model ahead of the first request; false when it is unavailable (keywords still work). */
  warm(): Promise<boolean>;
}

export const tauriNlBackend: NlBackend = {
  resolve: (text, mode = 'hybrid') => invoke<Resolution>('nl_resolve', { text, mode }),
  warm: () => invoke('nl_warm').then(
    () => true,
    () => false,
  ),
};

/** The stand-in: the WebAssembly engine with an embedding provider (the Web Worker model, a fake, or none). */
export function providerNlBackend(provider: EmbeddingProvider): NlBackend {
  return {
    resolve: (text, mode = 'hybrid') => resolve(text, mode === 'lexical' ? new NullProvider() : provider, { mode }),
    warm: () => provider.status().then(s => s.ready),
  };
}
