/**
 * The prompt for naming a relation, backed by `crates/db2e-core/src/naming.rs`.
 * Columns only: sample values are never included.
 *
 * Used only by the browser build's naming worker (the desktop and Android apps name relations in the backend), so
 * it reads the WebAssembly engine, and only when called.
 */
import { engine } from '../../engine';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/** The model the naming worker loads. */
export function namingModelId(): string {
  return engine<string>('naming.modelId');
}

export function namingMessages(columns: string[]): ChatMessage[] {
  return engine<ChatMessage[]>('naming.promptMessages', columns);
}
