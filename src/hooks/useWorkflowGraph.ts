/**
 * useWorkflowGraph — thin React Flow state/ref hook backed by the Rust workflow
 * state machine (`crates/db2e-core/src/workflow/graph.rs`).
 *
 * All graph mutation, canonical ordering, layout, edge bridging, undo/redo, and
 * snapshot parsing/validation run in Rust; TypeScript only keeps React state in
 * sync and forwards React Flow UI events.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  MarkerType,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import { engine } from '../engine';
import { topologicalSortWorkflow, validateSequence } from '../utils/workflowValidation';
import { validateEdgeConnection } from '../utils/edgeRules';
import type { ValidationResult } from '../types';

export const START_NODE_ID = '0';
export const SNAPSHOT_FORMAT = 'db2e-workflow';
export const SNAPSHOT_VERSION = 3;

export interface WorkflowSnapshot {
  format?: string;
  version: number;
  timestamp: string;
  nodes: Node[];
  edges: Edge[];
  nextId: number;
  operationCount: number;
}

type LogLevel = 'info' | 'success' | 'error' | 'warning';

interface GraphLog {
  level: LogLevel;
  message: string;
}

interface GraphState {
  nodes: Node[];
  edges: Edge[];
  history: string[];
  redoStack: Node[];
  nextId: number;
}

interface MutationResult {
  ok: boolean;
  state: GraphState;
  logs: GraphLog[];
}

interface BatchMutationResult {
  added: string[];
  state: GraphState;
  logs: GraphLog[];
}

/** Position of the n-th node (0 is Start): rows of 5, left to right, like lines of text. */
export function nodePosition(n: number): { x: number; y: number } {
  return engine<{ x: number; y: number }>('workflow.nodePosition', n);
}

function createStartNode(): Node {
  return engine<Node>('workflow.createStartNode');
}

export function isStartNode(node: Node): boolean {
  return node.id === START_NODE_ID || String(node.data?.label ?? '').toLowerCase() === 'start';
}

/** Rebuild sequential edges for the full chain (used after batch mutations). */
export function buildChainEdges(nodes: Node[]): Edge[] {
  return engine<Edge[]>('workflow.buildChainEdges', nodes);
}

export interface UseWorkflowGraphOptions {
  /** Receives validation errors/warnings and success messages. */
  log?: (level: LogLevel, message: string) => void;
}

export function useWorkflowGraph({ log }: UseWorkflowGraphOptions = {}) {
  const [nodes, setNodes] = useState<Node[]>(() => [createStartNode()]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [redoStack, setRedoStack] = useState<Node[]>([]);
  const nextIdRef = useRef(1);
  const lastValidationErrorRef = useRef<string | null>(null);
  const historyRef = useRef<string[]>([]);

  // Eager mirrors — mutated synchronously alongside setState so consecutive
  // calls in one tick (e.g. batch adds) always observe fresh state.
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const redoStackRef = useRef(redoStack);

  const commitNodes = useCallback((updater: (current: Node[]) => Node[]) => {
    nodesRef.current = updater(nodesRef.current);
    setNodes(nodesRef.current);
  }, []);

  const commitEdges = useCallback((updater: (current: Edge[]) => Edge[]) => {
    edgesRef.current = updater(edgesRef.current);
    setEdges(edgesRef.current);
  }, []);

  const commitRedoStack = useCallback((next: Node[]) => {
    redoStackRef.current = next;
    setRedoStack(next);
  }, []);

  const readState = useCallback(
    (): GraphState => ({
      nodes: nodesRef.current,
      edges: edgesRef.current,
      history: historyRef.current,
      redoStack: redoStackRef.current,
      nextId: nextIdRef.current,
    }),
    [],
  );

  const applyState = useCallback(
    (next: GraphState) => {
      commitNodes(() => next.nodes);
      commitEdges(() => next.edges);
      historyRef.current = next.history;
      commitRedoStack(next.redoStack);
      nextIdRef.current = next.nextId;
    },
    [commitNodes, commitEdges, commitRedoStack],
  );

  const emitLogs = useCallback(
    (entries: GraphLog[]) => {
      for (const entry of entries) log?.(entry.level, entry.message);
    },
    [log],
  );

  // Keep mirrors aligned with drag/selection changes flowing through React Flow.
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const getExecutionPlan = useCallback(() => {
    const startNode = nodesRef.current.find(isStartNode);
    return topologicalSortWorkflow(
      nodesRef.current,
      edgesRef.current,
      startNode?.id ?? START_NODE_ID,
      { fallbackToNodeOrderOnEmptyEdges: false },
    );
  }, []);

  const operationLabels = useCallback((): string[] => {
    const topo = getExecutionPlan();
    return topo.hasCycle ? [] : topo.operationLabels;
  }, [getExecutionPlan]);

  const placedOperationLabels = useCallback((): string[] => {
    return nodesRef.current.filter(n => !isStartNode(n)).map(n => String(n.data?.label || ''));
  }, []);

  const validateWorkflow = useCallback((): ValidationResult => {
    return validateSequence(nodesRef.current, edgesRef.current);
  }, []);

  const onNodesChange = useCallback(
    (changes: Parameters<typeof applyNodeChanges>[0]) =>
      commitNodes(current => applyNodeChanges(changes, current)),
    [commitNodes],
  );

  const onEdgesChange = useCallback(
    (changes: Parameters<typeof applyEdgeChanges>[0]) =>
      commitEdges(current => applyEdgeChanges(changes, current)),
    [commitEdges],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      const result = validateEdgeConnection(connection, nodesRef.current, edgesRef.current);
      if (!result.isValid) {
        log?.('error', result.error || 'Invalid connection');
        return;
      }
      const nodeMap = new Map<string, Node>(nodesRef.current.map(n => [n.id, n]));
      const sourceNode = nodeMap.get(connection.source || '');
      const targetNode = nodeMap.get(connection.target || '');
      const sourceLabel = String(sourceNode?.data?.label || (connection.source === START_NODE_ID ? 'Start' : connection.source));
      const targetLabel = String(targetNode?.data?.label || (connection.target === START_NODE_ID ? 'Start' : connection.target));

      commitEdges(current =>
        addEdge(
          {
            ...connection,
            markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: '#0d9488' },
            style: { strokeWidth: 2.5 },
            type: 'flow',
          },
          current,
        ),
      );
      log?.('info', `Connected: ${sourceLabel} → ${targetLabel}`);
    },
    [commitEdges, log],
  );

  const isValidConnection = useCallback((connection: Connection | Edge): boolean => {
    const result = validateEdgeConnection(connection, nodesRef.current, edgesRef.current);
    lastValidationErrorRef.current = !result.isValid && result.error ? result.error : null;
    return result.isValid;
  }, []);

  const onConnectEnd = useCallback(
    (_event: MouseEvent | TouchEvent, connectionState: any) => {
      if (connectionState?.toNode && connectionState?.isValid === false && lastValidationErrorRef.current) {
        log?.('error', lastValidationErrorRef.current);
      }
      lastValidationErrorRef.current = null;
    },
    [log],
  );

  const tryAddOperation = useCallback(
    (label: string): boolean => {
      const res = engine<MutationResult>('workflow.tryAddOperation', readState(), label);
      if (res.ok) applyState(res.state);
      emitLogs(res.logs);
      return res.ok;
    },
    [applyState, emitLogs, readState],
  );

  const addOperationsBatch = useCallback(
    (labels: string[]): string[] => {
      const res = engine<BatchMutationResult>('workflow.addOperationsBatch', readState(), labels);
      if (res.added.length > 0) applyState(res.state);
      emitLogs(res.logs);
      return res.added;
    },
    [applyState, emitLogs, readState],
  );

  const undo = useCallback(() => {
    const res = engine<MutationResult>('workflow.undo', readState());
    if (res.ok) applyState(res.state);
    emitLogs(res.logs);
  }, [applyState, emitLogs, readState]);

  const redo = useCallback(() => {
    const res = engine<MutationResult>('workflow.redo', readState());
    if (res.ok || res.state.redoStack.length !== redoStackRef.current.length) {
      applyState(res.state);
    }
    emitLogs(res.logs);
  }, [applyState, emitLogs, readState]);

  const clearGraph = useCallback(() => {
    applyState({
      nodes: [createStartNode()],
      edges: [],
      history: [],
      redoStack: [],
      nextId: 1,
    });
  }, [applyState]);

  const replaceGraph = useCallback(
    (nextNodes: Node[], nextEdges?: Edge[], nextId?: number) => {
      const next = engine<GraphState>(
        'workflow.replaceGraph',
        nextNodes,
        nextEdges ?? null,
        nextId ?? null,
      );
      applyState(next);
    },
    [applyState],
  );

  const serializeSnapshot = useCallback((): WorkflowSnapshot => {
    const current = nodesRef.current;
    return {
      format: SNAPSHOT_FORMAT,
      version: SNAPSHOT_VERSION,
      timestamp: new Date().toISOString(),
      nodes: current,
      edges: edgesRef.current,
      nextId: nextIdRef.current,
      operationCount: current.filter(n => !isStartNode(n)).length,
    };
  }, []);

  const loadSnapshot = useCallback(
    (raw: string | object): boolean => {
      try {
        const res = engine<MutationResult>('workflow.loadSnapshot', raw);
        if (res.ok) applyState(res.state);
        emitLogs(res.logs);
        return res.ok;
      } catch (error) {
        log?.('error', `Load failed: ${(error as Error).message}`);
        return false;
      }
    },
    [applyState, emitLogs, log],
  );

  return {
    nodes,
    edges,
    canUndo: nodes.some(n => !isStartNode(n)),
    canRedo: redoStack.length > 0,
    operationLabels: operationLabels(),
    placedOperationLabels: placedOperationLabels(),
    validateWorkflow,
    getExecutionPlan,
    tryAddOperation,
    addOperationsBatch,
    undo,
    redo,
    clearGraph,
    replaceGraph,
    serializeSnapshot,
    loadSnapshot,
    onNodesChange,
    onEdgesChange,
    onConnect,
    onConnectEnd,
    isValidConnection,
  };
}
