/**
 * useWorkflowGraph: the canvas's view of a workflow graph the engine owns
 * (`crates/dbe2-core/src/workflow/store.rs`).
 *
 * Every change (adding steps, connecting, removing, moving, undo/redo, loading) is sent to the engine as an action;
 * the engine applies the pipeline rules, keeps the graph, and returns what to draw. This hook only shows the last
 * view it returned and forwards React Flow's events. Actions run one after another, in the order they were made.
 *
 * Purely visual state that React Flow needs on every frame (a node being dragged, selection, measured sizes) stays
 * here; a drag is sent to the engine when it ends.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { applyEdgeChanges, applyNodeChanges, type Connection, type Edge, type EdgeChange, type Node, type NodeChange } from '@xyflow/react';
import { call } from '../services/api/backend';
import type { ValidationResult } from '../types';

export const START_NODE_ID = '0';
export const SNAPSHOT_FORMAT = 'dbe2-workflow';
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

/** What the engine returns for a workspace: everything the canvas draws. */
export interface GraphView {
  nodes: Node[];
  edges: Edge[];
  nextId: number;
  canUndo: boolean;
  canRedo: boolean;
  operationLabels: string[];
  placedOperationLabels: string[];
  /** The placed steps in run order (the phone's list). */
  orderedSteps: string[];
  /** Steps not yet placed whose every dependency is placed (the engine decides; the palette shows them as ready). */
  readyOperations: string[];
  validation: ValidationResult;
}

export interface GraphOutcome {
  ok: boolean;
  added: string[];
  logs: GraphLog[];
  view: GraphView;
}

/** The engine's actions (`store::Action`). */
export type GraphAction =
  | { type: 'get' }
  | { type: 'addOperation'; label: string }
  | { type: 'addOperations'; labels: string[] }
  | { type: 'addWithPrerequisites'; label: string }
  | { type: 'replaceSteps'; labels: string[] }
  | { type: 'applyPlan'; plan: string[]; extend: boolean }
  | { type: 'buildFullPipeline' }
  | { type: 'toggleStep'; label: string }
  | { type: 'applyDefaultGoal' }
  | { type: 'connect'; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }
  | { type: 'removeEdges'; ids: string[] }
  | { type: 'removeNodes'; ids: string[] }
  | { type: 'moveNodes'; positions: Array<{ id: string; position: { x: number; y: number } }> }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'clear' }
  | { type: 'replace'; nodes: Node[]; edges?: Edge[] | null; nextId?: number | null }
  | { type: 'load'; snapshot: unknown };

export function isStartNode(node: Node): boolean {
  return node.id === START_NODE_ID || String(node.data?.label ?? '').toLowerCase() === 'start';
}

const EMPTY_VIEW: GraphView = {
  nodes: [],
  edges: [],
  nextId: 1,
  canUndo: false,
  canRedo: false,
  operationLabels: [],
  placedOperationLabels: [],
  orderedSteps: [],
  readyOperations: [],
  validation: { isValid: true, errors: [], warnings: [] },
};

let workspaceCounter = 0;

/** Keeps React Flow's own per-node state (selection, measured size) when the engine's view replaces the nodes. */
function mergeUiState(next: Node[], current: Node[]): Node[] {
  const byId = new Map(current.map(n => [n.id, n]));
  return next.map(n => {
    const old = byId.get(n.id);
    return old ? { ...n, selected: old.selected, measured: old.measured, width: old.width, height: old.height } : n;
  });
}

export interface UseWorkflowGraphOptions {
  /** Receives validation errors/warnings and success messages. */
  log?: (level: LogLevel, message: string) => void;
}

export function useWorkflowGraph({ log }: UseWorkflowGraphOptions = {}) {
  /** This canvas's graph in the engine. */
  const [workspace] = useState(() => `graph-${Date.now().toString(36)}-${++workspaceCounter}`);
  const [view, setView] = useState<GraphView>(EMPTY_VIEW);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const viewRef = useRef(view);
  const nodesRef = useRef(nodes);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const logRef = useRef(log);
  logRef.current = log;

  const show = useCallback((next: GraphView) => {
    viewRef.current = next;
    setView(next);
    nodesRef.current = mergeUiState(next.nodes, nodesRef.current);
    setNodes(nodesRef.current);
    setEdges(next.edges);
  }, []);

  /** Sends one action; actions are applied in order, each after the previous one has returned. */
  const dispatch = useCallback(
    (action: GraphAction): Promise<GraphOutcome> => {
      const run = queue.current.then(async () => {
        try {
          const out = await call<GraphOutcome>('workflow.dispatch', workspace, action);
          show(out.view);
          for (const entry of out.logs) logRef.current?.(entry.level, entry.message);
          return out;
        } catch (e) {
          logRef.current?.('error', `The workflow could not be updated: ${(e as Error)?.message ?? e}`);
          return { ok: false, added: [], logs: [], view: viewRef.current } satisfies GraphOutcome;
        }
      });
      queue.current = run;
      return run;
    },
    [show, workspace],
  );

  useEffect(() => {
    void dispatch({ type: 'get' });
    return () => {
      void call('workflow.forget', workspace).catch(() => undefined);
    };
  }, [dispatch, workspace]);

  // ----- React Flow events ---------------------------------------------------------------------------------------

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // Drag, selection and measured sizes are drawn at once; structural changes go to the engine.
      nodesRef.current = applyNodeChanges(
        changes.filter(c => c.type !== 'remove'),
        nodesRef.current,
      );
      setNodes(nodesRef.current);
      const removed = changes.flatMap(c => (c.type === 'remove' ? [c.id] : []));
      if (removed.length) void dispatch({ type: 'removeNodes', ids: removed });
      const dropped = changes.flatMap(c =>
        c.type === 'position' && c.dragging === false && c.position ? [{ id: c.id, position: c.position }] : [],
      );
      if (dropped.length) void dispatch({ type: 'moveNodes', positions: dropped });
    },
    [dispatch],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      setEdges(current => applyEdgeChanges(changes.filter(c => c.type !== 'remove'), current));
      const removed = changes.flatMap(c => (c.type === 'remove' ? [c.id] : []));
      if (removed.length) void dispatch({ type: 'removeEdges', ids: removed });
    },
    [dispatch],
  );

  /** Targets the engine allows for the edge being dragged (asked when the drag starts). */
  const allowedTargets = useRef<{ source: string; targets: Set<string> } | null>(null);

  const onConnectStart = useCallback(
    (_event: unknown, params: { nodeId?: string | null }) => {
      const source = params?.nodeId;
      allowedTargets.current = null;
      if (!source) return Promise.resolve();
      // After pending actions, so the answer is about the graph as it will be.
      return queue.current
        .then(() => call<string[]>('workflow.connectableTargets', workspace, source))
        .then(targets => {
          allowedTargets.current = { source, targets: new Set(targets) };
        })
        .catch(() => undefined);
    },
    [workspace],
  );

  const isValidConnection = useCallback((connection: Connection | Edge): boolean => {
    const allowed = allowedTargets.current;
    return Boolean(allowed && allowed.source === connection.source && allowed.targets.has(connection.target));
  }, []);

  const onConnect = useCallback(
    (connection: Connection) => {
      void dispatch({
        type: 'connect',
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      });
    },
    [dispatch],
  );

  /** A drop on a node the engine does not allow: ask it to connect anyway, so it says why it refuses. */
  const onConnectEnd = useCallback(
    (_event: MouseEvent | TouchEvent, connectionState: { isValid?: boolean | null; fromNode?: Node | null; toNode?: Node | null }) => {
      const from = connectionState?.fromNode?.id;
      const to = connectionState?.toNode?.id;
      if (from && to && connectionState?.isValid === false) void dispatch({ type: 'connect', source: from, target: to });
      allowedTargets.current = null;
    },
    [dispatch],
  );

  // ----- Actions -------------------------------------------------------------------------------------------------

  const tryAddOperation = useCallback(
    async (label: string) => (await dispatch({ type: 'addOperation', label })).ok,
    [dispatch],
  );
  const addOperationsBatch = useCallback(
    async (labels: string[]) => (await dispatch({ type: 'addOperations', labels })).added,
    [dispatch],
  );
  const addWithPrerequisites = useCallback(
    async (label: string) => (await dispatch({ type: 'addWithPrerequisites', label })).added,
    [dispatch],
  );
  const replaceSteps = useCallback(
    async (labels: string[]) => (await dispatch({ type: 'replaceSteps', labels })).ok,
    [dispatch],
  );
  const applyPlan = useCallback(
    (plan: string[], extend: boolean) => dispatch({ type: 'applyPlan', plan, extend }),
    [dispatch],
  );
  /** Every operation in canonical order; resolves to the steps (empty if the engine refused). */
  const buildFullPipeline = useCallback(async () => {
    const out = await dispatch({ type: 'buildFullPipeline' });
    return out.ok ? out.added : [];
  }, [dispatch]);
  const toggleStep = useCallback(async (label: string) => (await dispatch({ type: 'toggleStep', label })).ok, [dispatch]);
  const applyDefaultGoal = useCallback(async () => (await dispatch({ type: 'applyDefaultGoal' })).ok, [dispatch]);
  const undo = useCallback(() => dispatch({ type: 'undo' }).then(() => undefined), [dispatch]);
  const redo = useCallback(() => dispatch({ type: 'redo' }).then(() => undefined), [dispatch]);
  /** Resolves once every action sent so far has been applied. */
  const settled = useCallback(() => queue.current.then(() => undefined), []);
  const clearGraph = useCallback(() => dispatch({ type: 'clear' }).then(() => undefined), [dispatch]);
  const replaceGraph = useCallback(
    (nextNodes: Node[], nextEdges?: Edge[], nextId?: number) =>
      dispatch({ type: 'replace', nodes: nextNodes, edges: nextEdges ?? null, nextId: nextId ?? null }).then(() => undefined),
    [dispatch],
  );
  const loadSnapshot = useCallback(
    async (raw: string | object) => {
      let snapshot: unknown = raw;
      if (typeof raw === 'string') {
        try {
          snapshot = JSON.parse(raw);
        } catch (e) {
          logRef.current?.('error', `Load failed: ${(e as Error).message}`);
          return false;
        }
      }
      return (await dispatch({ type: 'load', snapshot })).ok;
    },
    [dispatch],
  );

  /** The graph as the engine last returned it, as a file. */
  const serializeSnapshot = useCallback((): WorkflowSnapshot => {
    const v = viewRef.current;
    return {
      format: SNAPSHOT_FORMAT,
      version: SNAPSHOT_VERSION,
      timestamp: new Date().toISOString(),
      nodes: v.nodes,
      edges: v.edges,
      nextId: v.nextId,
      operationCount: v.placedOperationLabels.length,
    };
  }, []);

  return {
    nodes,
    edges,
    canUndo: view.canUndo,
    canRedo: view.canRedo,
    /** The steps a run executes, in order. */
    operationLabels: view.operationLabels,
    placedOperationLabels: view.placedOperationLabels,
    orderedSteps: view.orderedSteps,
    readyOperations: view.readyOperations,
    /** Whether the engine has answered at least once (a new canvas is empty until then). */
    loaded: view !== EMPTY_VIEW,
    /** The engine's check of the whole graph. */
    validation: view.validation,
    tryAddOperation,
    addOperationsBatch,
    addWithPrerequisites,
    replaceSteps,
    applyPlan,
    buildFullPipeline,
    toggleStep,
    applyDefaultGoal,
    undo,
    redo,
    settled,
    clearGraph,
    replaceGraph,
    serializeSnapshot,
    loadSnapshot,
    onNodesChange,
    onEdgesChange,
    onConnect,
    onConnectStart,
    onConnectEnd,
    isValidConnection,
  };
}
