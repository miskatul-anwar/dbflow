import type { Edge, Node } from '@xyflow/react';
import { engine } from '../engine';
import { ValidationResult } from '../types';
import {
  START_NODE_ID,
  topologicalSortWorkflow,
  getTopologicalOrder,
  type TopologicalSortOptions,
  type TopologicalSortResult,
} from './workflowTopology';

export {
  START_NODE_ID,
  topologicalSortWorkflow,
  getTopologicalOrder,
  type TopologicalSortOptions,
  type TopologicalSortResult,
};

/**
 * Validates a workflow graph (explicit edge array or implied sequential chain when `edges` is omitted).
 * Implemented in `crates/db2e-core/src/workflow/rules.rs`.
 */
export function validateSequence(nodes: Node[], edges?: Edge[]): ValidationResult {
  return engine<ValidationResult>(
    'workflow.validateSequence',
    nodes ?? [],
    Array.isArray(edges) ? edges : null,
  );
}
