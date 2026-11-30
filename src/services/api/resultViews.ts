/**
 * Asks the engine for a finished result's display views. The engine keeps finished results (by the `resultId` they
 * carry, see `crates/db2e-core/src/lib.rs` `results`) and derives what the results pages show; the interface only
 * renders it.
 *
 * Desktop and Android: the Tauri backend (`engine_result_views`). Browser build: the WebAssembly engine, its
 * stand-in backend, through the same two calls. A result the engine no longer has (restored from the interface's
 * cache after a restart, or produced by another engine instance) is handed back once with `register`.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- engine results are untyped (see ResultViews) */
import { invoke } from '@tauri-apps/api/core';
import { engine } from '../../engine';
import { inTauri } from '../../utils/platform';
import type { ResultViews } from '../../hooks/useResultViews';

interface Backend {
  views(resultId: string): Promise<ResultViews | null>;
  register(result: unknown): Promise<string>;
}

const tauri: Backend = {
  views: resultId => invoke<ResultViews | null>('engine_result_views', { resultId }),
  register: result => invoke<string>('engine_result_register', { result }),
};

const wasm: Backend = {
  views: async resultId => engine<ResultViews | null>('result.views', resultId),
  register: async result => engine<string>('result.register', result),
};

export async function loadResultViews(result: any): Promise<ResultViews> {
  const backend = inTauri() ? tauri : wasm;
  const id = typeof result?.resultId === 'string' ? result.resultId : null;
  const kept = id ? await backend.views(id) : null;
  if (kept) return kept;
  const views = await backend.views(await backend.register(result));
  if (!views) throw new Error('The engine could not prepare these results.');
  return views;
}
