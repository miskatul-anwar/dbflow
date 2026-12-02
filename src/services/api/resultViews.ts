/**
 * Asks the engine for a finished result's display views. The engine keeps finished results (by the `resultId` they
 * carry, see `crates/dbe2-core/src/lib.rs` `results`) and derives what the results pages show; the interface only
 * renders it.
 *
 * Through the backend bridge (`backend.ts`): the Tauri backend in the app, the WebAssembly engine in the browser. A result the engine no longer has (restored from the interface's
 * cache after a restart, or produced by another engine instance) is handed back once with `register`.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- engine results are untyped (see ResultViews) */
import { call } from './backend';
import type { ResultViews } from '../../hooks/useResultViews';

export async function loadResultViews(result: any): Promise<ResultViews> {
  const id = typeof result?.resultId === 'string' ? result.resultId : null;
  const kept = id ? await call<ResultViews | null>('result.views', id) : null;
  if (kept) return kept;
  const views = await call<ResultViews | null>('result.views', await call<string>('result.register', result));
  if (!views) throw new Error('The engine could not prepare these results.');
  return views;
}
