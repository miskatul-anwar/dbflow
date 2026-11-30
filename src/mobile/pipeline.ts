/**
 * The phone app's pipeline: a set of operations, always closed under dependencies, shown as a list
 * instead of a canvas. Backed by `crates/db2e-core/src/workflow/{operations,planner}.rs`.
 */
import { engine, engineReady } from '../engine';
import { OPERATIONS } from '../config/operations';

export type Phase = 'PREP' | 'ANALYZE' | 'NORMAL' | 'OUTPUT';

export interface Goal {
  id: string;
  title: string;
  blurb: string;
  targets: string[];
}

const goalsTarget: Goal[] = [];
let goalsLoaded = false;

function ensureGoals(): void {
  if (goalsLoaded) return;
  goalsTarget.push(...engine<Goal[]>('workflow.goals'));
  goalsLoaded = true;
}

if (engineReady()) ensureGoals();

/** One tap, one sensible pipeline. */
export const GOALS: Goal[] = new Proxy(goalsTarget, {
  get(t, prop) {
    ensureGoals();
    const value = Reflect.get(t, prop, t);
    return typeof value === 'function' ? value.bind(t) : value;
  },
  has(t, prop) {
    ensureGoals();
    return Reflect.has(t, prop);
  },
  ownKeys(t) {
    ensureGoals();
    return Reflect.ownKeys(t);
  },
  getOwnPropertyDescriptor(t, prop) {
    ensureGoals();
    return Reflect.getOwnPropertyDescriptor(t, prop);
  },
});

export const DEFAULT_GOAL: Goal = new Proxy({} as Goal, {
  get(_t, prop) {
    ensureGoals();
    const first = goalsTarget[0];
    const value = Reflect.get(first, prop, first);
    return typeof value === 'function' ? value.bind(first) : value;
  },
  ownKeys() {
    ensureGoals();
    return Reflect.ownKeys(goalsTarget[0]);
  },
  getOwnPropertyDescriptor(_t, prop) {
    ensureGoals();
    return Reflect.getOwnPropertyDescriptor(goalsTarget[0], prop);
  },
});

export const PHASES: { id: Phase; title: string }[] = [
  { id: 'PREP', title: 'Prepare' },
  { id: 'ANALYZE', title: 'Analyze' },
  { id: 'NORMAL', title: 'Normalize' },
  { id: 'OUTPUT', title: 'Generate' },
];

/** Operations in run order. */
export function ordered(ops: Iterable<string>): string[] {
  return engine<string[]>('workflow.ordered', [...ops]);
}

export function planForGoal(goal: Goal): string[] {
  return engine<string[]>('workflow.planForGoal', {
    id: goal.id,
    title: goal.title,
    blurb: goal.blurb,
    targets: goal.targets,
  });
}

/** The goal whose pipeline is exactly `steps`, if any. */
export function goalOf(steps: readonly string[]): Goal | null {
  return engine<Goal | null>('workflow.goalOf', [...steps]);
}

export interface Toggle {
  steps: string[];
  /** Steps that came along: prerequisites added, or dependents removed. */
  alsoChanged: string[];
}

/** Tap on a step: add it with its prerequisites, or remove it with every step that depends on it. */
export function toggleStep(steps: readonly string[], op: string): Toggle {
  return engine<Toggle>('workflow.toggleStep', [...steps], op);
}

export const phaseOf = (op: string): Phase => (OPERATIONS[op]?.phase ?? 'PREP') as Phase;
