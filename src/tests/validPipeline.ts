/**
 * The engine always validates a run's pipeline, so tests list the steps they care about and let the engine's own
 * planner add every prerequisite, in a valid order. Tests can then never drift from the dependency rules.
 */
import { planFor } from '../services/nlp/workflow/planner';

export const validPipeline = (targets: string[]): string[] => planFor(targets).plan;
