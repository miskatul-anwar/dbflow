/**
 * The prompt for naming a relation, backed by `crates/db2e-core/src/naming.rs`.
 * Columns only: sample values are never included.
 */
import { engine } from '../../engine';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export const MODEL_ID: string = engine<string>('naming.modelId');

export function namingMessages(columns: string[]): ChatMessage[] {
  return engine<ChatMessage[]>('naming.promptMessages', columns);
}
