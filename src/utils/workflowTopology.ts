import type { Edge, Node } from '@xyflow/react';
import { engine } from '../engine';

export const START_NODE_ID = '0';

export interface TopologicalSortResult {
  sortedNodes: Node[];
  sortedLabels: string[];
  operationLabels: string[];
  hasCycle: boolean;
  cycleNodes?: string[];
  cycleNodeLabels: string[];
  unreachableNodeLabels: string[];
  errors: string[];
  errorMessage?: string;
}

export interface TopologicalSortOptions {
  /**
   * When false, an empty `edges` array is treated as an explicit graph with zero
   * connections (so nodes are unreachable from Start) instead of falling back to
   * node array order. Defaults to `true` for backwards compatibility.
   */
  fallbackToNodeOrderOnEmptyEdges?: boolean;
}

/**
 * Topologically sort React Flow workflow nodes based on edge dependencies
 * using the Rust `petgraph`-backed Kahn solver with deterministic tie-breaking and cycle detection.
 */
export function topologicalSortWorkflow(
  nodes: Node[],
  edges: Edge[] = [],
  startNodeId = START_NODE_ID,
  options: TopologicalSortOptions = {},
): TopologicalSortResult {
  return engine<TopologicalSortResult>(
    'workflow.topologicalSort',
    nodes ?? [],
    edges ?? [],
    startNodeId,
    options,
  );
}

/**
 * Alias for getTopologicalOrder compatible with both test suites and internal callers.
 */
export const getTopologicalOrder = topologicalSortWorkflow;
