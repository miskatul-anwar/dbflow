/**
 * Pipeline planner: targets -> minimal valid pipeline.
 *
 * Thin binding over `crates/dbe2-core/src/workflow/planner.rs`.
 */
import { engine } from '../../../engine';

export interface PlanResult {
  /** Operations in a valid add-order (ascending `order`). */
  plan: string[];
  /** Subset of `plan` the user did not ask for directly (pulled in as dependencies). */
  addedAsDependencies: string[];
}

export class PlanConflictError extends Error {
  constructor(
    public excluded: string[],
    public targets: string[],
    /** For each excluded operation, the requested targets that need it. */
    public neededBy: Record<string, string[]> = {},
  ) {
    super(`Excluded operation(s) are required: ${excluded.join(', ')}`);
    this.name = 'PlanConflictError';
  }
}

interface PlanForResponse {
  ok?: PlanResult;
  conflict?: {
    excluded: string[];
    targets: string[];
    neededBy: Record<string, string[]>;
    message: string;
  };
}

export function dependencyClosure(targets: string[]): Set<string> {
  return new Set(engine<string[]>('workflow.dependencyClosure', targets));
}

export function planFor(targets: string[], exclude: ReadonlySet<string> = new Set()): PlanResult {
  const res = engine<PlanForResponse>('workflow.planFor', targets, [...exclude]);
  if (res.conflict) {
    throw new PlanConflictError(res.conflict.excluded, res.conflict.targets, res.conflict.neededBy);
  }
  return res.ok!;
}

/**
 * What clicking `label` on the palette should add when some prerequisites are
 * missing: the not-yet-placed part of its dependency closure, in valid order.
 */
export function prerequisitesToAdd(
  label: string,
  placed: readonly string[],
): { add: string[]; prerequisites: string[] } {
  return engine<{ add: string[]; prerequisites: string[] }>('workflow.prerequisitesToAdd', label, [...placed]);
}

/** True when every dependency of `label` is already on the canvas. */
export function dependenciesMet(label: string, placed: readonly string[]): boolean {
  return engine<boolean>('workflow.dependenciesMet', label, [...placed]);
}
