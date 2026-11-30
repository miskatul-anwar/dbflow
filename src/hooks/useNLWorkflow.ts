/**
 * Glue between the natural-language resolver and the workflow canvas.
 *
 * Side effects (network, notifications, running) live here, outside any state
 * updater. Batch undo restores a snapshot because `graph.undo` removes one
 * node at a time.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../services/notify';
import { engine } from '../engine';
import { OPERATIONS } from '../config/operations';
import { providerNlBackend, tauriNlBackend, NullProvider, type EmbeddingProvider, type NlBackend, type Resolution } from '../services/nlp/workflow';
import { inTauri } from '../utils/platform';
import { createAppProvider } from '../services/nlp/workflow/workerExtractor';
import type { useWorkflowGraph, WorkflowSnapshot } from './useWorkflowGraph';

type Graph = ReturnType<typeof useWorkflowGraph>;

export type EmbeddingStatus = 'checking' | 'ready' | 'offline';
export type ApplyMode = 'replace' | 'extend';

export interface UseNLWorkflowOptions {
  graph: Graph;
  /** Runs the pipeline currently on the canvas. */
  run: () => void;
  hasFiles: boolean;
  /** The workspace the notifications are about. */
  workspaceId?: string;
  /** Called when an applied request names options other than steps, such as a SQL dialect. */
  onOptions?: (options: Resolution['options']) => void;
  /** Override for tests: resolve with this embedding provider in the WebAssembly engine. */
  provider?: EmbeddingProvider;
}

/** Operations still missing from the canvas, if the plan can simply be appended. */
export function extensionFor(placed: string[], plan: string[]): string[] | null {
  return engine<string[] | null>('workflow.extensionFor', placed, plan);
}

function failedResolution(e: unknown): Resolution {
  return {
    targets: [],
    excluded: [],
    plan: [],
    addedAsDependencies: [],
    options: {},
    confidence: 'none',
    candidates: [],
    source: 'lexical',
    message: `Something went wrong reading that request (${(e as Error)?.message ?? 'unknown error'}). Try rephrasing it.`,
  };
}

let sharedBackend: NlBackend | null = null;
/**
 * The app resolves requests in the Tauri backend; the browser build in its stand-in (the WebAssembly engine with
 * one shared embedding worker, so one copy of the model in memory for every tab).
 */
export function getSharedNlBackend(): NlBackend {
  if (!sharedBackend) {
    let provider: EmbeddingProvider;
    try {
      provider = createAppProvider();
    } catch {
      provider = new NullProvider();
    }
    sharedBackend = inTauri() ? tauriNlBackend : providerNlBackend(provider);
  }
  return sharedBackend;
}

export function useNLWorkflow({ graph, run, hasFiles, workspaceId, onOptions, provider: injected }: UseNLWorkflowOptions) {
  const backend = useMemo<NlBackend>(() => (injected ? providerNlBackend(injected) : getSharedNlBackend()), [injected]);

  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<WorkflowSnapshot | null>(null);
  const [embeddings, setEmbeddings] = useState<EmbeddingStatus>('checking');
  const pendingRun = useRef<number | null>(null);
  const requestId = useRef(0);

  // Probe once; this also warms the model so the first request is fast. The result is kept in `embeddings` for diagnostics; nothing is shown to the user.
  useEffect(() => {
    let cancelled = false;
    void backend.warm().then(ready => {
      if (!cancelled) setEmbeddings(ready ? 'ready' : 'offline');
    });
    return () => {
      cancelled = true;
    };
  }, [backend]);

  const submit = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const id = ++requestId.current;
      setQuery(clean);
      setBusy(true);
      try {
        const res = await backend.resolve(clean);
        if (id !== requestId.current) return; // a newer request superseded this one
        setResolution(res);
        if (res.source === 'lexical' && res.confidence === 'none') setEmbeddings(e => (e === 'checking' ? 'offline' : e));
      } catch (e) {
        // resolve() is meant not to throw; if it does, say so instead of leaving a spinner or an unhandled rejection.
        if (id === requestId.current) setResolution(failedResolution(e));
      } finally {
        if (id === requestId.current) setBusy(false);
      }
    },
    [backend],
  );

  /** Re-plan for one chosen candidate ("Did you mean…"). */
  const pickCandidate = useCallback(
    async (operation: string) => {
      const id = ++requestId.current;
      setBusy(true);
      try {
        const res = await backend.resolve(operation, 'lexical');
        if (id === requestId.current) setResolution(res);
      } catch (e) {
        if (id === requestId.current) setResolution(failedResolution(e));
      } finally {
        if (id === requestId.current) setBusy(false);
      }
    },
    [backend],
  );

  const dismiss = useCallback(() => {
    requestId.current++;
    setResolution(null);
    setBusy(false);
  }, []);

  /** Put the canvas back as it was before the last natural-language build, in one step. */
  const undoBuild = useCallback(() => {
    if (!undoSnapshot) return;
    graph.replaceGraph(undoSnapshot.nodes, undoSnapshot.edges, undoSnapshot.nextId);
    setUndoSnapshot(null);
  }, [graph, undoSnapshot]);

  const apply = useCallback(
    (res: Resolution, { run: runAfter, mode = 'replace' }: { run: boolean; mode?: ApplyMode }) => {
      if (res.plan.length === 0) return;
      const known = res.plan.filter(p => OPERATIONS[p]);
      if (known.length !== res.plan.length || new Set(known).size !== known.length) {
        toast('error', 'That request produced an invalid pipeline. Nothing was changed.');
        return;
      }
      const before = graph.serializeSnapshot();
      const placed = graph.placedOperationLabels;
      let toAdd = res.plan;
      if (mode === 'extend' && placed.length > 0) {
        const ext = extensionFor(placed, res.plan);
        if (ext === null) {
          toast('error', 'This request cannot extend the current workflow. Use Replace.');
          return;
        }
        toAdd = ext;
      } else {
        graph.clearGraph();
      }
      const added = graph.addOperationsBatch(toAdd);
      if (toAdd.length > 0 && added.length < toAdd.length) {
        graph.replaceGraph(before.nodes, before.edges, before.nextId);
        toast('error', 'Could not apply pipeline changes to the current workflow.');
        return;
      }
      if (res.options.dialect) onOptions?.(res.options);
      // Undo is offered in the toast and stays in the command bar until the next build.
      setUndoSnapshot(before);
      if (runAfter) pendingRun.current = res.plan.length;
      // With Apply & Run the run's own outcome follows, so the build is not announced separately.
      else
        toast('success', `Pipeline built: ${res.plan.length} steps`, {
          action: {
            label: 'Undo',
            onClick: () => {
              graph.replaceGraph(before.nodes, before.edges, before.nextId);
              setUndoSnapshot(null);
            },
          },
        });
      setResolution(null);
    },
    [graph, onOptions, workspaceId],
  );

  // Run once React has committed the new nodes (handleRun reads state from its closure).
  useEffect(() => {
    if (pendingRun.current === null) return;
    if (graph.placedOperationLabels.length >= pendingRun.current) {
      pendingRun.current = null;
      if (hasFiles) run();
      else toast('error', 'Upload a data file to run the pipeline.');
    }
  }, [graph.nodes, graph.placedOperationLabels.length, hasFiles, run, workspaceId]);

  return {
    query,
    resolution,
    busy,
    embeddings,
    hasNodes: graph.placedOperationLabels.length > 0,
    placed: graph.placedOperationLabels,
    hasFiles,
    submit,
    pickCandidate,
    apply,
    dismiss,
    canUndoBuild: undoSnapshot !== null,
    undoBuild,
  };
}

export type NLWorkflow = ReturnType<typeof useNLWorkflow>;
