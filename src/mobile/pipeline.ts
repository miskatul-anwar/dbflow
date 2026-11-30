/**
 * The phone app's pipeline is a set of operations shown as a list instead of a canvas. The engine keeps it (closed
 * under dependencies, see `workflow/store.rs` `toggleStep` / `applyDefaultGoal`); this module only has what the list
 * displays.
 */
import { OPERATIONS } from '../config/operations';

export type Phase = 'PREP' | 'ANALYZE' | 'NORMAL' | 'OUTPUT';

export const PHASES: { id: Phase; title: string }[] = [
  { id: 'PREP', title: 'Prepare' },
  { id: 'ANALYZE', title: 'Analyze' },
  { id: 'NORMAL', title: 'Normalize' },
  { id: 'OUTPUT', title: 'Generate' },
];

export const phaseOf = (op: string): Phase => (OPERATIONS[op]?.phase ?? 'PREP') as Phase;
