import type { Connection, Edge, Node } from '@xyflow/react';
import { engine } from '../engine';
import { TERMINAL_OPERATIONS } from '../config/operations';

export { TERMINAL_OPERATIONS };

export interface EdgeValidationResult {
  isValid: boolean;
  error?: string;
  warning?: string;
}

export type EdgeConnectionCandidate =
  | Connection
  | Edge
  | { source: string | null; target: string | null; [key: string]: any };

/**
 * Validates whether an incoming -> outgoing edge connection between two nodes
 * satisfies all DB2E pipeline rules (implemented in `crates/db2e-core/src/workflow/rules.rs`).
 */
export function validateEdgeConnection(
  connection: EdgeConnectionCandidate,
  nodes: Node[],
  existingEdges: Edge[],
): EdgeValidationResult {
  return engine<EdgeValidationResult>(
    'workflow.validateEdge',
    connection ?? {},
    nodes ?? [],
    existingEdges ?? [],
  );
}

/**
 * Boolean helper for React Flow's `isValidConnection` prop.
 */
export function isValidEdgeConnection(
  connection: EdgeConnectionCandidate,
  nodes: Node[],
  existingEdges: Edge[],
): boolean {
  return validateEdgeConnection(connection, nodes, existingEdges).isValid;
}
