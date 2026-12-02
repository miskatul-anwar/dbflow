/**
 * The one way the interface reaches the engine (crates/dbe2-core).
 *
 * Desktop and Android: the Tauri backend (`engine_call`, run off the UI thread). The WebAssembly engine is not
 * loaded in the app at all. Browser build, tests and the CLI: the WebAssembly engine, as a stand-in backend behind
 * the same asynchronous calls, so components never know (or depend on) which one answers.
 */
import { invoke } from '@tauri-apps/api/core';
import { engine } from '../../engine';
import { inTauri } from '../../utils/platform';

/** Calls an engine method with positional arguments. */
export function call<T>(method: string, ...args: unknown[]): Promise<T> {
  if (inTauri()) return invoke<T>('engine_call', { method, args });
  return new Promise<T>(resolve => resolve(engine<T>(method, ...args)));
}
