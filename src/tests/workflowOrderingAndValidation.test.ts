// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { Edge, Node } from '@xyflow/react';
import { ALL_OPERATION_NAMES, OPERATIONS } from '../config/operations';
import {
  SNAPSHOT_FORMAT,
  SNAPSHOT_VERSION,
  START_NODE_ID,
  useWorkflowGraph,
} from '../hooks/useWorkflowGraph';
import { useNLWorkflow } from '../hooks/useNLWorkflow';
import { FakeEmbeddingProvider } from '../services/nlp/workflow';
import { planFor, prerequisitesToAdd } from '../services/nlp/workflow/planner';
import { TERMINAL_OPERATIONS, validateEdgeConnection } from '../utils/edgeRules';
import { topologicalSortWorkflow, validateSequence } from '../utils/workflowValidation';
import * as engineClient from '../services/api/engineClient';
import { engine } from '../engine';

// Fixture builders: the engine's own layout and chaining (the app asks the engine through workflow actions).
const nodePosition = (n: number) => engine<{ x: number; y: number }>('workflow.nodePosition', n);
const buildChainEdges = (nodes: Node[]) => engine<Edge[]>('workflow.buildChainEdges', nodes);
import App from '../App';
import { MobileWorkspace } from '../mobile/MobileWorkspace';

const SCREENSHOT_INVALID_PIPELINE = [
  'Data Loader',
  'Data Cleaner',
  'Atomicity Checker',
  'Data Type Profiler',
  '1NF',
  'FD Miner',
  '2NF',
  '3NF',
  'BCNF',
  '4NF',
  'Lossless Check',
  'Dependency Preservation',
  'Report Generator',
  'Key Discovery',
  'Relation Detector',
  'Cardinality Analyzer',
  'ERD Generator',
  'Relation Generator',
  'SQL Generator',
  'Column Classifier',
];

function makeChain(labels: string[]): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [
    { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' },
    ...labels.map((label, idx) => ({
      id: String(idx + 1),
      position: nodePosition(idx + 1),
      data: {
        label,
        phase: OPERATIONS[label]?.phase ?? 'PREP',
        operationId: OPERATIONS[label]?.id ?? label.toLowerCase(),
        order: OPERATIONS[label]?.order ?? idx + 1,
      },
      type: 'tealNode',
    })),
  ];
  return { nodes, edges: buildChainEdges(nodes) };
}

function assertAllEdgesValid(nodes: Node[], edges: Edge[]): void {
  const seen: Edge[] = [];
  for (const edge of edges) {
    const res = validateEdgeConnection({ source: edge.source, target: edge.target }, nodes, seen);
    expect(res.isValid, `Invalid edge ${edge.source} -> ${edge.target}: ${res.error}`).toBe(true);
    seen.push(edge);
  }
}

describe('validateSequence enforces edge connection rules consistently', () => {
  it('rejects the exact invalid pipeline from the user report (with edges, without edges, and with empty edges)', () => {
    const { nodes, edges } = makeChain(SCREENSHOT_INVALID_PIPELINE);

    for (const edgeArg of [edges, undefined]) {
      const result = validateSequence(nodes, edgeArg);
      expect(result.isValid).toBe(false);
      expect(result.errors.some(e => e.includes('Report Generator') && e.includes('terminal'))).toBe(true);
      expect(
        result.errors.some(e => e.includes('SQL Generator') && e.includes('Column Classifier')),
      ).toBe(true);
    }

    // Explicit empty edges on a graph with operation nodes is treated as disconnected from Start
    const disconnected = validateSequence(nodes, []);
    expect(disconnected.isValid).toBe(false);
    expect(disconnected.errors.some(e => e.includes('No operations are connected to Start'))).toBe(true);
    expect(disconnected.warnings.some(w => w.includes('not connected to Start'))).toBe(true);
  });

  it('treats explicit empty edges [] with operation nodes as disconnected while preserving omitted edges and topologicalSortWorkflow backwards compat', () => {
    const { nodes } = makeChain(['Data Loader', 'Data Cleaner']);

    // Omitted edges => implied chain validation succeeds
    const omitted = validateSequence(nodes);
    expect(omitted.isValid).toBe(true);
    expect(omitted.errors).toEqual([]);

    // Explicit empty edges => disconnected from Start
    const explicitEmpty = validateSequence(nodes, []);
    expect(explicitEmpty.isValid).toBe(false);
    expect(explicitEmpty.errors).toContain('No operations are connected to Start');
    expect(explicitEmpty.warnings.some(w => w.includes('Data Loader') && w.includes('Data Cleaner'))).toBe(true);

    // Explicit empty edges with multiple ops and no Start node => also rejected
    const opsWithoutStart = nodes.filter(n => n.id !== START_NODE_ID);
    const noStartEmpty = validateSequence(opsWithoutStart, []);
    expect(noStartEmpty.isValid).toBe(false);
    expect(noStartEmpty.errors).toContain('No operations are connected to Start');

    // topologicalSortWorkflow(nodes, []) preserves default fallback for existing callers
    const defaultTopo = topologicalSortWorkflow(nodes, []);
    expect(defaultTopo.operationLabels).toEqual(['Data Loader', 'Data Cleaner']);

    // Strict empty-edge option reports zero reachable operations and lists unreachable nodes
    const strictTopo = topologicalSortWorkflow(nodes, [], START_NODE_ID, {
      fallbackToNodeOrderOnEmptyEdges: false,
    });
    expect(strictTopo.hasCycle).toBe(false);
    expect(strictTopo.operationLabels).toEqual([]);
    expect(strictTopo.unreachableNodeLabels).toEqual(['Data Loader', 'Data Cleaner']);
  });

  it('rejects outgoing edges from terminal operations (Report Generator)', () => {
    const { nodes, edges } = makeChain([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      '1NF',
      'FD Miner',
      'Key Discovery',
      '2NF',
      'Lossless Check',
      'Dependency Preservation',
      'Report Generator',
      'ERD Generator',
    ]);
    const result = validateSequence(nodes, edges);
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.includes("'Report Generator' is a terminal output operation"))).toBe(true);
  });

  it('rejects backward phase / order edges even when declared dependencies are satisfied', () => {
    // Column Classifier depends only on Data Type Profiler, which precedes 1NF,
    // but 1NF (step 6) -> Column Classifier (step 5) violates forward order.
    const { nodes, edges } = makeChain([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      '1NF',
      'Column Classifier',
    ]);
    const result = validateSequence(nodes, edges);
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.includes('Pipeline connections must flow forward'))).toBe(true);
  });

  it('rejects direct prerequisite bypass edges in a branching graph (e.g. Data Type Profiler -> 3NF)', () => {
    const { nodes, edges } = makeChain([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      '1NF',
      'FD Miner',
      '2NF',
      '3NF',
    ]);
    // Replace 2NF -> 3NF with Data Type Profiler -> 3NF while 2NF remains reachable
    const tamperedEdges = [
      ...edges.filter(e => e.target !== '8'),
      { id: 'e4-8', source: '4', target: '8' },
    ];
    const result = validateSequence(nodes, tamperedEdges);
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.includes("'3NF' requires direct input from '2NF'"))).toBe(true);
  });

  it('rejects duplicate parallel edges, dangling edges, and Start self-loops', () => {
    const { nodes, edges } = makeChain(['Data Loader', 'Data Cleaner']);

    const dupDistinctId = validateSequence(nodes, [
      ...edges,
      { id: 'dup-edge', source: '1', target: '2' },
    ]);
    expect(dupDistinctId.isValid).toBe(false);
    expect(dupDistinctId.errors.some(e => e.includes('already exists'))).toBe(true);

    const dupSameId = validateSequence(nodes, [...edges, { ...edges[1] }]);
    expect(dupSameId.isValid).toBe(false);
    expect(dupSameId.errors.some(e => e.includes('already exists'))).toBe(true);

    const dangling = validateSequence(nodes, [
      ...edges,
      { id: 'dangling', source: '2', target: '999' },
    ]);
    expect(dangling.isValid).toBe(false);
    expect(dangling.errors.some(e => e.includes('does not exist'))).toBe(true);

    const startSelfLoop = validateSequence(
      [{ id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' }],
      [{ id: 'e0-0', source: START_NODE_ID, target: START_NODE_ID }],
    );
    expect(startSelfLoop.isValid).toBe(false);
    expect(startSelfLoop.errors.some(e => e.includes('Cannot connect a node to itself'))).toBe(true);
  });

  it('accepts a valid branching DAG where every edge satisfies edge rules and dependencies', () => {
    const { nodes } = makeChain([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      'Column Classifier',
      '1NF',
      'FD Miner',
      'Key Discovery',
      '2NF',
      '3NF',
      'Lossless Check',
      'Dependency Preservation',
      'ERD Generator',
      'Relation Generator',
      'SQL Generator',
      'Report Generator',
    ]);
    const idOf = (label: string) => nodes.find(n => n.data?.label === label)!.id;
    const edge = (from: string, to: string): Edge => ({
      id: `e-${from}-${to}`,
      source: from === 'Start' ? START_NODE_ID : idOf(from),
      target: idOf(to),
    });

    const dagEdges: Edge[] = [
      edge('Start', 'Data Loader'),
      edge('Data Loader', 'Data Cleaner'),
      edge('Data Cleaner', 'Atomicity Checker'),
      edge('Atomicity Checker', 'Data Type Profiler'),
      edge('Data Type Profiler', 'Column Classifier'),
      edge('Data Type Profiler', '1NF'),
      edge('1NF', 'FD Miner'),
      edge('FD Miner', 'Key Discovery'),
      edge('Key Discovery', 'ERD Generator'),
      edge('FD Miner', '2NF'),
      edge('2NF', '3NF'),
      edge('3NF', 'Relation Generator'),
      edge('Relation Generator', 'SQL Generator'),
      edge('2NF', 'Lossless Check'),
      edge('2NF', 'Dependency Preservation'),
      edge('Lossless Check', 'Report Generator'),
      edge('Dependency Preservation', 'Report Generator'),
    ];

    const result = validateSequence(nodes, dagEdges);
    expect(result.isValid, JSON.stringify(result.errors)).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('accepts an empty workflow ([Start], []) and the full canonical chain', () => {
    const startOnly: Node[] = [
      { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' },
    ];
    expect(validateSequence(startOnly, []).isValid).toBe(true);
    expect(validateSequence(startOnly).isValid).toBe(true);

    const { nodes, edges } = makeChain(ALL_OPERATION_NAMES);
    const full = validateSequence(nodes, edges);
    expect(full.isValid, JSON.stringify(full.errors)).toBe(true);
    expect(full.errors).toEqual([]);
  });
});

describe('useWorkflowGraph keeps chains canonically ordered and edge-valid', () => {
  it('reproducing the screenshot palette click sequence yields the canonical valid pipeline', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    const clicks = [
      '4NF',
      'Report Generator',
      'ERD Generator',
      'Relation Detector',
      'Cardinality Analyzer',
      'SQL Generator',
      'Column Classifier',
    ];

    for (const target of clicks) {
      await act(async () => {
        const { add } = prerequisitesToAdd(target, result.current.placedOperationLabels);
        await result.current.addOperationsBatch(add);
      });
    }

    const errors = logs.filter(([level]) => level === 'error');
    expect(errors).toEqual([]);

    // Exact canonical order across all 20 operations
    expect(result.current.placedOperationLabels).toEqual(ALL_OPERATION_NAMES);
    expect(result.current.operationLabels).toEqual(ALL_OPERATION_NAMES);

    // Every edge satisfies validateEdgeConnection and Report Generator has no outgoing edges
    assertAllEdgesValid(result.current.nodes, result.current.edges);
    const reportNode = result.current.nodes.find(n => n.data?.label === 'Report Generator')!;
    expect(result.current.edges.filter(e => e.source === reportNode.id)).toEqual([]);

    // Full workflow validation passes
    const validation = result.current.validation;
    expect(validation.isValid, JSON.stringify(validation.errors)).toBe(true);

    // Positions match canonical grid with no overlaps
    result.current.nodes.forEach((node, idx) => {
      expect(node.position).toEqual(nodePosition(idx));
    });
  });

  it('inserting Column Classifier after 1NF splices it between Data Type Profiler and 1NF', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    await act(async () => {
      await result.current.addOperationsBatch(planFor(['1NF']).plan);
    });
    expect(result.current.operationLabels).toEqual([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      '1NF',
    ]);

    await act(async () => {
      expect(await result.current.tryAddOperation('Column Classifier')).toBe(true);
    });

    expect(result.current.operationLabels).toEqual([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      'Column Classifier',
      '1NF',
    ]);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
    expect(result.current.validation.isValid).toBe(true);
  });

  it('property: arbitrary sequences of palette clicks always yield a canonically ordered, edge-valid pipeline', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...ALL_OPERATION_NAMES), { minLength: 1, maxLength: 10 }),
        async clicks => {
          const logs: Array<[string, string]> = [];
          const { result } = renderHook(() =>
            useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
          );
          await act(async () => { await result.current.settled(); });

          for (const target of clicks) {
            await act(async () => {
              if (result.current.placedOperationLabels.includes(target)) return;
              const { add } = prerequisitesToAdd(target, result.current.placedOperationLabels);
              await result.current.addOperationsBatch(add);
            });
          }

          expect(logs.filter(([level]) => level === 'error')).toEqual([]);

          const placed = result.current.placedOperationLabels;
          const orders = placed.map(label => OPERATIONS[label].order);
          expect([...orders].sort((a, b) => a - b)).toEqual(orders);
          expect(result.current.operationLabels).toEqual(placed);

          // No terminal operation ever has an outgoing edge
          for (const terminal of TERMINAL_OPERATIONS) {
            const node = result.current.nodes.find(n => n.data?.label === terminal);
            if (node) {
              expect(result.current.edges.some(e => e.source === node.id)).toBe(false);
            }
          }

          assertAllEdgesValid(result.current.nodes, result.current.edges);
          expect(result.current.validation.isValid).toBe(true);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('undo and redo preserve canonical ordering, positions, and edge validity after mid-chain insertions', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    await act(async () => {
      await result.current.addOperationsBatch(planFor(['Report Generator']).plan);
    });
    const beforeInsert = [...result.current.operationLabels];

    await act(async () => {
      expect(await result.current.tryAddOperation('Column Classifier')).toBe(true);
    });
    expect(result.current.operationLabels).toContain('Column Classifier');
    expect(result.current.operationLabels.indexOf('Column Classifier')).toBe(4);
    expect(result.current.operationLabels.at(-1)).toBe('Report Generator');
    assertAllEdgesValid(result.current.nodes, result.current.edges);

    // Undo removes Column Classifier (most recently added) and closes Data Type Profiler -> 1NF cleanly
    await act(async () => { await result.current.undo(); });
    expect(result.current.operationLabels).toEqual(beforeInsert);
    expect(result.current.validation.isValid).toBe(true);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
    result.current.nodes.forEach((node, idx) => {
      expect(node.position).toEqual(nodePosition(idx));
    });

    // Redo restores Column Classifier back into its canonical slot (not after Report Generator)
    await act(async () => { await result.current.redo(); });
    expect(result.current.operationLabels.indexOf('Column Classifier')).toBe(4);
    expect(result.current.operationLabels.at(-1)).toBe('Report Generator');
    expect(result.current.validation.isValid).toBe(true);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
  });

  it('redo refuses to restore an operation whose dependency was manually removed', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    await act(async () => {
      await result.current.addOperationsBatch(['Data Loader', 'Data Cleaner', 'Atomicity Checker']);
    });
    await act(async () => { await result.current.undo(); }); // removes Atomicity Checker
    expect(result.current.canRedo).toBe(true);

    // Manually delete Data Cleaner via React Flow node change
    const cleaner = result.current.nodes.find(n => n.data?.label === 'Data Cleaner')!;
    await act(async () => {
      result.current.onNodesChange([{ type: 'remove', id: cleaner.id }]);
      await result.current.settled();
      result.current.onEdgesChange(
        result.current.edges
          .filter(e => e.source === cleaner.id || e.target === cleaner.id)
          .map(e => ({ type: 'remove' as const, id: e.id })),
      );
    });

    await act(async () => { await result.current.redo(); });
    expect(result.current.placedOperationLabels).not.toContain('Atomicity Checker');
    expect(logs.some(([level, msg]) => level === 'error' && msg.includes('Missing dependencies'))).toBe(true);
  });

  it('preserves a custom branching DAG when adding operations from the palette', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    await act(async () => {
      await result.current.addOperationsBatch(planFor(['Key Discovery', '2NF']).plan);
    });

    // Convert Key Discovery -> 2NF into a branch: FD Miner -> Key Discovery AND FD Miner -> 2NF
    const fdMiner = result.current.nodes.find(n => n.data?.label === 'FD Miner')!;
    const keyDisc = result.current.nodes.find(n => n.data?.label === 'Key Discovery')!;
    const nf2 = result.current.nodes.find(n => n.data?.label === '2NF')!;
    const edgeToRemove = result.current.edges.find(e => e.source === keyDisc.id && e.target === nf2.id)!;

    await act(async () => {
      result.current.onEdgesChange([{ type: 'remove', id: edgeToRemove.id }]);
      await result.current.settled();
      result.current.onConnect({
        source: fdMiner.id,
        target: nf2.id,
        sourceHandle: 'b',
        targetHandle: 't',
      });
    });

    // Adding ERD Generator should attach to Key Discovery without wiping the custom branch
    await act(async () => {
      expect(await result.current.tryAddOperation('ERD Generator')).toBe(true);
      expect(await result.current.tryAddOperation('3NF')).toBe(true);
    });

    const erd = result.current.nodes.find(n => n.data?.label === 'ERD Generator')!;
    const nf3 = result.current.nodes.find(n => n.data?.label === '3NF')!;
    expect(result.current.edges.some(e => e.source === fdMiner.id && e.target === nf2.id)).toBe(true);
    expect(result.current.edges.some(e => e.source === fdMiner.id && e.target === keyDisc.id)).toBe(true);
    expect(result.current.edges.some(e => e.source === keyDisc.id && e.target === erd.id)).toBe(true);
    expect(result.current.edges.some(e => e.source === nf2.id && e.target === nf3.id)).toBe(true);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
    expect(result.current.validation.isValid).toBe(true);
  });

  it('rejects tryAddOperation when a custom graph already contains an invalid edge', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    // Inject a custom non-chain graph containing an invalid Report Generator -> Data Cleaner edge
    const { nodes, edges } = makeChain(planFor(['Report Generator']).plan);
    const reportNode = nodes.find(n => n.data?.label === 'Report Generator')!;
    const cleanerNode = nodes.find(n => n.data?.label === 'Data Cleaner')!;
    const badEdges: Edge[] = [
      ...edges,
      { id: 'bad-terminal', source: reportNode.id, target: cleanerNode.id },
    ];

    await act(async () => {
      await result.current.replaceGraph(nodes, badEdges);
    });

    let added = true;
    await act(async () => {
      added = await result.current.tryAddOperation('Column Classifier');
    });

    expect(added).toBe(false);
    expect(result.current.placedOperationLabels).not.toContain('Column Classifier');
    expect(logs.some(([level]) => level === 'error')).toBe(true);
  });

  it('loadSnapshot rejects saved workflows with invalid edges and accepts valid serialized snapshots', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    // Invalid screenshot snapshot (with edges)
    const invalid = makeChain(SCREENSHOT_INVALID_PIPELINE);
    let loaded = true;
    await act(async () => {
      loaded = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        timestamp: new Date().toISOString(),
        nodes: invalid.nodes,
        edges: invalid.edges,
        nextId: invalid.nodes.length + 1,
        operationCount: invalid.nodes.length - 1,
      });
    });
    expect(loaded).toBe(false);
    expect(result.current.placedOperationLabels).toEqual([]);
    expect(logs.some(([level, msg]) => level === 'error' && msg.includes('invalid sequence'))).toBe(true);

    // Invalid screenshot snapshot (with empty edges array)
    await act(async () => {
      loaded = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        timestamp: new Date().toISOString(),
        nodes: invalid.nodes,
        edges: [],
        nextId: invalid.nodes.length + 1,
        operationCount: invalid.nodes.length - 1,
      });
    });
    expect(loaded).toBe(false);

    // Valid snapshot built synchronously via addOperationsBatch + serializeSnapshot
    let snapshot: ReturnType<typeof result.current.serializeSnapshot> | null = null;
    await act(async () => {
      await result.current.addOperationsBatch(planFor(['3NF', 'Report Generator']).plan);
      await result.current.tryAddOperation('Column Classifier');
      snapshot = result.current.serializeSnapshot();
    });
    expect(snapshot!.edges.length).toBe(snapshot!.nodes.length - 1);

    await act(async () => { await result.current.clearGraph(); });
    expect(result.current.placedOperationLabels).toEqual([]);

    await act(async () => {
      loaded = await result.current.loadSnapshot(snapshot!);
    });
    expect(loaded).toBe(true);
    expect(result.current.validation.isValid).toBe(true);
    expect(result.current.operationLabels).toContain('Column Classifier');
    expect(result.current.operationLabels.at(-1)).toBe('Report Generator');
  });

  it('rejects a single non-Start invalid operation node in validateSequence', () => {
    const single3NF: Node[] = [
      { id: '1', position: nodePosition(1), data: { label: '3NF', phase: 'NORMAL', order: 12 }, type: 'tealNode' },
    ];
    const res3nf = validateSequence(single3NF);
    expect(res3nf.isValid).toBe(false);
    expect(res3nf.errors.some(e => e.includes('3NF requires 2NF'))).toBe(true);

    const singleUnknown: Node[] = [
      { id: '1', position: nodePosition(1), data: { label: 'NonExistentOp' }, type: 'tealNode' },
    ];
    const resUnknown = validateSequence(singleUnknown, []);
    expect(resUnknown.isValid).toBe(false);
    expect(resUnknown.errors.some(e => e.includes('Unknown operation'))).toBe(true);
  });

  it('rejects workflows where edges exist but zero operations are connected to Start', () => {
    const { nodes, edges } = makeChain(['Data Loader', 'Data Cleaner', 'Atomicity Checker']);
    const withoutStartEdge = edges.filter(e => e.source !== START_NODE_ID);
    const res = validateSequence(nodes, withoutStartEdge);
    expect(res.isValid).toBe(false);
    expect(res.errors.some(e => e.includes('No operations are connected to Start'))).toBe(true);
  });

  it('undo bridges incoming -> outgoing edges in a branching DAG instead of severing downstream nodes', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    await act(async () => {
      await result.current.addOperationsBatch(planFor(['Key Discovery', '3NF']).plan);
      await result.current.tryAddOperation('Column Classifier');
    });

    // Manually convert downstream into a valid branching DAG: FD Miner -> Key Discovery & FD Miner -> 2NF
    const fdMiner = result.current.nodes.find(n => n.data?.label === 'FD Miner')!;
    const keyDisc = result.current.nodes.find(n => n.data?.label === 'Key Discovery')!;
    const nf2 = result.current.nodes.find(n => n.data?.label === '2NF')!;
    const edgeToRemove = result.current.edges.find(e => e.source === keyDisc.id && e.target === nf2.id)!;

    await act(async () => {
      result.current.onEdgesChange([{ type: 'remove', id: edgeToRemove.id }]);
      await result.current.settled();
      result.current.onConnect({ source: fdMiner.id, target: nf2.id, sourceHandle: 'b', targetHandle: 't' });
      await result.current.settled();
    });

    // Undo removes Column Classifier (most recently added) and must reconnect Data Type Profiler -> 1NF
    await act(async () => { await result.current.undo(); });

    expect(result.current.placedOperationLabels).not.toContain('Column Classifier');
    expect(result.current.operationLabels).toContain('1NF');
    expect(result.current.operationLabels).toContain('3NF');
    expect(result.current.operationLabels).toContain('Key Discovery');
    expect(result.current.operationLabels.length).toBe(result.current.placedOperationLabels.length);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
    expect(result.current.validation.isValid).toBe(true);
  });

  it('undo after loadSnapshot removes a dependent-free leaf even when snapshot nodes are unsorted', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    // Valid DAG where nodes array is stored in reverse order (Data Loader is last in nodes[])
    const nodes: Node[] = [
      { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' },
      { id: '5', position: nodePosition(5), data: { label: '1NF', phase: 'NORMAL', order: 6 }, type: 'tealNode' },
      { id: '4', position: nodePosition(4), data: { label: 'Data Type Profiler', phase: 'PREP', order: 4 }, type: 'tealNode' },
      { id: '3', position: nodePosition(3), data: { label: 'Atomicity Checker', phase: 'PREP', order: 3 }, type: 'tealNode' },
      { id: '2', position: nodePosition(2), data: { label: 'Data Cleaner', phase: 'PREP', order: 2 }, type: 'tealNode' },
      { id: '1', position: nodePosition(1), data: { label: 'Data Loader', phase: 'PREP', order: 1 }, type: 'tealNode' },
    ];
    const edges: Edge[] = [
      { id: 'e0-1', source: '0', target: '1' },
      { id: 'e1-2', source: '1', target: '2' },
      { id: 'e2-3', source: '2', target: '3' },
      { id: 'e3-4', source: '3', target: '4' },
      { id: 'e4-5', source: '4', target: '5' },
    ];

    let loaded = false;
    await act(async () => {
      loaded = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        timestamp: new Date().toISOString(),
        nodes,
        edges,
        nextId: 6,
        operationCount: 5,
      });
    });
    expect(loaded).toBe(true);

    await act(async () => { await result.current.undo(); });

    // Must remove 1NF (leaf), NOT Data Loader (root dependency)
    expect(result.current.placedOperationLabels).not.toContain('1NF');
    expect(result.current.placedOperationLabels).toContain('Data Loader');
    expect(result.current.operationLabels).toEqual([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
    ]);
    expect(result.current.validation.isValid).toBe(true);
  });

  it('does not overlap node positions when adding an operation after deleting a mid-chain node', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    await act(async () => {
      await result.current.addOperationsBatch(planFor(['1NF']).plan);
      await result.current.tryAddOperation('Column Classifier');
    });

    // Manually delete Column Classifier via React Flow changes, leaving 1NF at nodePosition(6)
    const classifier = result.current.nodes.find(n => n.data?.label === 'Column Classifier')!;
    await act(async () => {
      result.current.onNodesChange([{ type: 'remove', id: classifier.id }]);
      await result.current.settled();
      result.current.onEdgesChange(
        result.current.edges
          .filter(e => e.source === classifier.id || e.target === classifier.id)
          .map(e => ({ type: 'remove' as const, id: e.id })),
      );
    });

    await act(async () => {
      expect(await result.current.tryAddOperation('FD Miner')).toBe(true);
    });

    const nf1 = result.current.nodes.find(n => n.data?.label === '1NF')!;
    const fdMiner = result.current.nodes.find(n => n.data?.label === 'FD Miner')!;
    expect(fdMiner.position).not.toEqual(nf1.position);
  });

  it('loadSnapshot rejects malformed v2 snapshots with non-array nodes or edges without mutating state', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    let ok1 = true;
    let ok2 = true;
    await act(async () => {
      ok1 = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: [{ id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' } }],
        edges: {} as unknown as Edge[],
      });
      ok2 = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: 'not-an-array' as unknown as Node[],
        edges: [],
      });
    });

    expect(ok1).toBe(false);
    expect(ok2).toBe(false);
    expect(Array.isArray(result.current.edges)).toBe(true);
    expect(logs.filter(([level, msg]) => level === 'error' && msg.includes('Invalid workflow file format')).length).toBe(2);
  });

  it('keeps Start node first when inserting into a snapshot where Start is not at index 0', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    const start: Node = { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' };
    const loader: Node = {
      id: '1',
      position: nodePosition(1),
      data: { label: 'Data Loader', phase: 'PREP', order: 1 },
      type: 'tealNode',
    };

    // Case 1: replaceGraph with omitted edges materializes valid Start -> Data Loader
    await act(async () => {
      await result.current.replaceGraph([loader, start]);
    });
    expect(result.current.edges.length).toBe(1);
    expect(result.current.edges[0].source).toBe(START_NODE_ID);
    expect(result.current.edges[0].target).toBe('1');

    let added = false;
    await act(async () => {
      added = await result.current.tryAddOperation('Data Cleaner');
    });

    expect(added).toBe(true);
    expect(result.current.nodes[0].id).toBe(START_NODE_ID);
    expect(result.current.operationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    assertAllEdgesValid(result.current.nodes, result.current.edges);

    // Case 2: replaceGraph with explicit Start -> Data Loader edge while Start is at index 1
    await act(async () => {
      await result.current.replaceGraph([loader, start], [{ id: 'e0-1', source: START_NODE_ID, target: '1' }]);
    });
    await act(async () => {
      added = await result.current.tryAddOperation('Data Cleaner');
    });
    expect(added).toBe(true);
    expect(result.current.nodes[0].id).toBe(START_NODE_ID);
    expect(result.current.operationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
  });

  it('deleting all edges on a canvas disconnects operations in validateWorkflow, operationLabels, and tryAddOperation', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    await act(async () => {
      await result.current.addOperationsBatch(['Data Loader', 'Data Cleaner']);
    });
    expect(result.current.operationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    expect(result.current.validation.isValid).toBe(true);

    // Delete every edge via React Flow edge changes
    await act(async () => {
      result.current.onEdgesChange(
        result.current.edges.map(e => ({ type: 'remove' as const, id: e.id })),
      );
    });

    expect(result.current.edges).toEqual([]);
    expect(result.current.placedOperationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    expect(result.current.operationLabels).toEqual([]);

    const validation = result.current.validation;
    expect(validation.isValid).toBe(false);
    expect(validation.errors).toContain('No operations are connected to Start');

    // Adding a downstream op onto a fully disconnected canvas must not silently bypass Start disconnection
    let added = true;
    await act(async () => {
      added = await result.current.tryAddOperation('Atomicity Checker');
    });
    expect(added).toBe(false);
    expect(result.current.placedOperationLabels).toEqual(['Data Loader', 'Data Cleaner']);

    // Reconnecting Start -> Data Loader -> Data Cleaner restores execution validity
    const loader = result.current.nodes.find(n => n.data?.label === 'Data Loader')!;
    const cleaner = result.current.nodes.find(n => n.data?.label === 'Data Cleaner')!;
    await act(async () => {
      result.current.onConnect({ source: START_NODE_ID, target: loader.id, sourceHandle: 'b', targetHandle: 't' });
      await result.current.settled();
      result.current.onConnect({ source: loader.id, target: cleaner.id, sourceHandle: 'b', targetHandle: 't' });
      await result.current.settled();
    });
    expect(result.current.operationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    expect(result.current.validation.isValid).toBe(true);
  });

  it('loadSnapshot materializes chain edges when edges are omitted, rejects v3 explicit edges: [] with ops, and keeps legacy v2 edges: [] loadable', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    // 1. Valid v2 snapshot omitting `edges` completely
    const validChain = makeChain(['Data Loader', 'Data Cleaner', 'Atomicity Checker']);
    let ok = false;
    await act(async () => {
      ok = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: 2,
        timestamp: new Date().toISOString(),
        nodes: validChain.nodes,
        nextId: 4,
        operationCount: 3,
      });
    });
    expect(ok).toBe(true);
    expect(result.current.edges.length).toBe(3);
    expect(result.current.operationLabels).toEqual(['Data Loader', 'Data Cleaner', 'Atomicity Checker']);
    expect(result.current.validation.isValid).toBe(true);
    assertAllEdgesValid(result.current.nodes, result.current.edges);

    // 2. Valid v3 snapshot omitting `edges` where Start is not at index 0
    const startNode = validChain.nodes[0];
    const loaderNode = validChain.nodes[1];
    await act(async () => {
      ok = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: [loaderNode, startNode],
      });
    });
    expect(ok).toBe(true);
    expect(result.current.nodes[0].id).toBe(START_NODE_ID);
    expect(result.current.edges.length).toBe(1);
    expect(result.current.edges[0].source).toBe(START_NODE_ID);
    expect(result.current.edges[0].target).toBe(loaderNode.id);
    expect(result.current.validation.isValid).toBe(true);

    // 3. Invalid v2 snapshot omitting `edges` is rejected
    const invalidChain = makeChain(SCREENSHOT_INVALID_PIPELINE);
    await act(async () => {
      ok = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: 2,
        nodes: invalidChain.nodes,
      });
    });
    expect(ok).toBe(false);
    // Canvas remains unchanged from previous valid load
    expect(result.current.operationLabels).toEqual(['Data Loader']);

    // 4. Snapshot with explicit non-empty edges disconnected from Start is rejected
    await act(async () => {
      ok = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: validChain.nodes,
        edges: validChain.edges.filter(e => e.source !== START_NODE_ID),
      });
    });
    expect(ok).toBe(false);
    expect(logs.some(([level, msg]) => level === 'error' && msg.includes('No operations are connected to Start'))).toBe(
      true,
    );

    // 5. Current v3 snapshot with explicit `edges: []` and operation nodes (e.g. saved after deleting all edges) is rejected
    await act(async () => {
      await result.current.clearGraph();
      await result.current.addOperationsBatch(['Data Loader', 'Data Cleaner']);
    });
    await act(async () => {
      result.current.onEdgesChange(
        result.current.edges.map(e => ({ type: 'remove' as const, id: e.id })),
      );
    });
    const disconnectedSaved = result.current.serializeSnapshot();
    expect(disconnectedSaved.version).toBe(SNAPSHOT_VERSION);
    expect(disconnectedSaved.edges).toEqual([]);
    await act(async () => {
      await result.current.clearGraph();
      ok = await result.current.loadSnapshot(disconnectedSaved);
    });
    expect(ok).toBe(false);
    expect(result.current.placedOperationLabels).toEqual([]);

    // 6. Empty [Start] v3 snapshot with explicit `edges: []` or omitted `edges` loads cleanly
    for (const emptySnap of [
      { format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, nodes: [startNode] },
      { format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, nodes: [startNode], edges: [] },
    ]) {
      await act(async () => {
        ok = await result.current.loadSnapshot(emptySnap);
      });
      expect(ok).toBe(true);
      expect(result.current.edges).toEqual([]);
      expect(result.current.operationLabels).toEqual([]);
      expect(result.current.validation.isValid).toBe(true);
    }

    // 7. Legacy v2 snapshot with valid node list and `edges: []` remains backwards-compatible and materializes chain edges
    await act(async () => {
      ok = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: 2,
        nodes: validChain.nodes,
        edges: [],
      });
    });
    expect(ok).toBe(true);
    expect(result.current.edges.length).toBe(3);
    expect(result.current.operationLabels).toEqual(['Data Loader', 'Data Cleaner', 'Atomicity Checker']);
    expect(result.current.validation.isValid).toBe(true);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
  });

  it('replaceGraph and loadSnapshot clamp nextIdRef above maxNumericId and below MAX_SAFE_INTEGER to prevent node ID collisions', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    const start: Node = { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' };
    const loader5: Node = {
      id: '5',
      position: nodePosition(1),
      data: { label: 'Data Loader', phase: 'PREP', order: 1 },
      type: 'tealNode',
    };
    const edge05: Edge = { id: 'e0-5', source: START_NODE_ID, target: '5' };

    // Stale explicit nextId (2 <= maxNumericId 5) passed directly to replaceGraph
    await act(async () => {
      await result.current.replaceGraph([start, loader5], [edge05], 2);
    });
    await act(async () => {
      expect(await result.current.tryAddOperation('Data Cleaner')).toBe(true);
    });
    const idsAfterReplace = result.current.nodes.map(n => n.id);
    expect(new Set(idsAfterReplace).size).toBe(idsAfterReplace.length);
    expect(result.current.nodes.find(n => n.data?.label === 'Data Cleaner')?.id).toBe('6');

    // Equal explicit nextId (5 === maxNumericId 5) via loadSnapshot
    let loaded = false;
    await act(async () => {
      loaded = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: [start, loader5],
        edges: [edge05],
        nextId: 5,
      });
    });
    expect(loaded).toBe(true);
    await act(async () => {
      expect(await result.current.tryAddOperation('Data Cleaner')).toBe(true);
    });
    expect(result.current.nodes.find(n => n.data?.label === 'Data Cleaner')?.id).toBe('6');
    expect(result.current.serializeSnapshot().nextId).toBe(7);

    // Valid larger explicit nextId (20 > maxNumericId 5) is preserved
    await act(async () => {
      await result.current.replaceGraph([start, loader5], [edge05], 20);
    });
    await act(async () => {
      expect(await result.current.tryAddOperation('Data Cleaner')).toBe(true);
    });
    expect(result.current.nodes.find(n => n.data?.label === 'Data Cleaner')?.id).toBe('20');

    // Invalid / non-positive / NaN / unsafe-precision nextId falls back safely and produces unique sequential IDs
    for (const badNextId of [0, -4, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER, 1e20]) {
      await act(async () => {
        await result.current.replaceGraph([start, loader5], [edge05], badNextId);
      });
      await act(async () => {
        expect(await result.current.tryAddOperation('Data Cleaner')).toBe(true);
        expect(await result.current.tryAddOperation('Atomicity Checker')).toBe(true);
      });
      const ids = result.current.nodes.map(n => n.id);
      expect(new Set(ids).size).toBe(ids.length);
      const cleanerNode = result.current.nodes.find(n => n.data?.label === 'Data Cleaner')!;
      const atomicityNode = result.current.nodes.find(n => n.data?.label === 'Atomicity Checker')!;
      expect(Number(cleanerNode.id)).toBeGreaterThan(5);
      expect(Number(atomicityNode.id)).toBe(Number(cleanerNode.id) + 1);
    }
  });

  it('handles snapshots whose Start node uses a non-zero id consistently across graph and NL operations', async () => {
    const runSpy = vi.fn();
    const { result } = renderHook(() => {
      const graph = useWorkflowGraph();
      const nl = useNLWorkflow({
        graph,
        run: runSpy,
        hasFiles: true,
        provider: new FakeEmbeddingProvider(),
      });
      return { graph, nl };
    });
    await act(async () => { await result.current.graph.settled(); });

    const customStart: Node = {
      id: 'start',
      position: nodePosition(0),
      data: { label: 'Start' },
      type: 'startNode',
    };
    const ops = ['Data Loader', 'Data Cleaner', 'Atomicity Checker', 'Data Type Profiler', '1NF'].map((label, idx) => ({
      id: String(idx + 1),
      position: nodePosition(idx + 1),
      data: { label, phase: OPERATIONS[label].phase, operationId: OPERATIONS[label].id, order: OPERATIONS[label].order },
      type: 'tealNode',
    }));

    let ok = false;
    await act(async () => {
      ok = await result.current.graph.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: [customStart, ...ops],
      });
    });
    expect(ok).toBe(true);
    expect(result.current.graph.placedOperationLabels).toEqual([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      '1NF',
    ]);
    expect(result.current.graph.placedOperationLabels).not.toContain('Start');
    expect(result.current.graph.operationLabels).toEqual(result.current.graph.placedOperationLabels);
    expect(result.current.graph.serializeSnapshot().operationCount).toBe(5);

    // Mid-chain insertion keeps custom Start at nodePosition(0)
    await act(async () => {
      expect(await result.current.graph.tryAddOperation('Column Classifier')).toBe(true);
    });
    const startAfterInsert = result.current.graph.nodes.find(n => n.id === 'start')!;
    expect(startAfterInsert.position).toEqual(nodePosition(0));
    expect(result.current.graph.operationLabels).toEqual([
      'Data Loader',
      'Data Cleaner',
      'Atomicity Checker',
      'Data Type Profiler',
      'Column Classifier',
      '1NF',
    ]);
    assertAllEdgesValid(result.current.graph.nodes, result.current.graph.edges);

    // useNLWorkflow extend works when Start has custom id
    await act(async () => {
      await result.current.nl.apply(
        {
          targets: ['FD Miner'],
          excluded: [],
          plan: planFor(['Column Classifier', 'FD Miner']).plan,
          addedAsDependencies: [],
          requiredBy: {},
          options: {},
          confidence: 'high',
          candidates: [],
          source: 'lexical',
        },
        { run: false, mode: 'extend' },
      );
    });
    expect(result.current.graph.operationLabels).toContain('FD Miner');

    // Undoing all operations stops at Start and never removes Start
    for (let i = 0; i < 10; i++) {
      await act(async () => { await result.current.graph.undo(); });
    }
    expect(result.current.graph.nodes.map(n => n.id)).toEqual(['start']);
    expect(result.current.graph.canUndo).toBe(false);
  });

  it('rejects malformed snapshot entries, duplicate node IDs, and sanitizes missing positions cleanly', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    // Malformed null/primitive elements in nodes or edges fail with format error, not crash
    for (const bad of [
      { format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, nodes: [null], edges: [] },
      { format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, nodes: [{ id: '', data: { label: 'Start' } }], edges: [] },
      {
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: [{ id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' } }],
        edges: [null],
      },
    ]) {
      let ok = true;
      await act(async () => {
        ok = await result.current.loadSnapshot(bad as object);
      });
      expect(ok).toBe(false);
    }
    expect(logs.filter(([level, msg]) => level === 'error' && msg === 'Invalid workflow file format').length).toBe(3);

    // Duplicate node IDs are rejected explicitly in validateSequence and loadSnapshot (and do not emit a phantom empty cycle)
    const dupNodes: Node[] = [
      { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' } },
      { id: '1', position: nodePosition(1), data: { label: 'Data Loader', phase: 'PREP', order: 1 } },
      { id: '1', position: nodePosition(2), data: { label: 'Data Cleaner', phase: 'PREP', order: 2 } },
    ];
    const dupEdges: Edge[] = [{ id: 'e0-1', source: START_NODE_ID, target: '1' }];

    const topoDup = topologicalSortWorkflow(dupNodes, dupEdges);
    expect(topoDup.hasCycle).toBe(false);

    const valDup = validateSequence(dupNodes, dupEdges);
    expect(valDup.isValid).toBe(false);
    expect(valDup.errors.some(e => e.includes('Duplicate node id'))).toBe(true);

    let dupLoaded = true;
    await act(async () => {
      dupLoaded = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: dupNodes,
        edges: dupEdges,
      });
    });
    expect(dupLoaded).toBe(false);

    // Missing position on an otherwise valid snapshot node is filled with a valid grid position
    let okMissingPos = false;
    await act(async () => {
      okMissingPos = await result.current.loadSnapshot({
        format: SNAPSHOT_FORMAT,
        version: SNAPSHOT_VERSION,
        nodes: [
          { id: START_NODE_ID, data: { label: 'Start' } },
          { id: '1', data: { label: 'Data Loader', phase: 'PREP', order: 1 } },
        ],
        edges: [{ source: START_NODE_ID, target: '1' }],
      });
    });
    expect(okMissingPos).toBe(true);
    expect(typeof result.current.nodes[0].position?.x).toBe('number');
    expect(typeof result.current.nodes[1].position?.x).toBe('number');
    expect(typeof result.current.edges[0].id).toBe('string');
  });

  it('undo never fabricates an invalid Start -> non-PREP bridge edge on a linear chain', async () => {
    const { result } = renderHook(() => useWorkflowGraph());
    await act(async () => { await result.current.settled(); });
    const start: Node = { id: START_NODE_ID, position: nodePosition(0), data: { label: 'Start' }, type: 'startNode' };
    const nf1: Node = {
      id: '2',
      position: nodePosition(2),
      data: { label: '1NF', phase: 'NORMAL', order: 6 },
      type: 'tealNode',
    };

    // Start with [Start, 1NF] (custom incomplete graph), then add Data Loader so Data Loader is last in history
    await act(async () => {
      await result.current.replaceGraph([start, nf1], []);
    });
    await act(async () => {
      // Data Loader is inserted into [Start, Data Loader, 1NF] with Start -> Data Loader
      expect(await result.current.tryAddOperation('Data Loader')).toBe(true);
    });
    // Wire Data Loader -> 1NF to form a linear chain [Start, Data Loader, 1NF]
    const loader = result.current.nodes.find(n => n.data?.label === 'Data Loader')!;
    await act(async () => {
      result.current.onConnect({ source: loader.id, target: nf1.id, sourceHandle: 'b', targetHandle: 't' });
      await result.current.settled();
    });

    // Undo picks Data Loader (most recent in history with no direct semantic dependent in [Data Loader, 1NF])
    await act(async () => { await result.current.undo(); });
    // Must NOT fabricate invalid Start -> 1NF edge
    expect(result.current.edges.some(e => e.source === START_NODE_ID && e.target === nf1.id)).toBe(false);
    assertAllEdgesValid(result.current.nodes, result.current.edges);
  });

  it('rejects dangling edges even when nodes array is empty', () => {
    const res = validateSequence([], [{ id: 'e-bad', source: '1', target: '2' }]);
    expect(res.isValid).toBe(false);
    expect(res.errors.some(e => e.includes('does not exist'))).toBe(true);
  });

  it('does not replay a stale validation error in onConnectEnd after a valid connection check', async () => {
    const logs: Array<[string, string]> = [];
    const { result } = renderHook(() =>
      useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }),
    );
    await act(async () => { await result.current.settled(); });

    await act(async () => {
      await result.current.addOperationsBatch(['Data Loader', 'Data Cleaner']);
    });

    // The engine says which targets are valid when a drag starts; the canvas only looks them up.
    await act(async () => {
      await result.current.onConnectStart(null, { nodeId: '2' });
    });
    expect(result.current.isValidConnection({ source: '2', target: '1', sourceHandle: 'b', targetHandle: 't' })).toBe(false);
    await act(async () => {
      await result.current.onConnectStart(null, { nodeId: START_NODE_ID });
    });
    expect(result.current.isValidConnection({ source: START_NODE_ID, target: '2', sourceHandle: 'b', targetHandle: 't' })).toBe(true);
    // A drop the engine allowed reports nothing.
    await act(async () => {
      result.current.onConnectEnd({} as MouseEvent, { fromNode: { id: START_NODE_ID } as Node, toNode: { id: '2' } as Node, isValid: true });
      await result.current.settled();
    });

    expect(logs.filter(([level]) => level === 'error')).toEqual([]);
  });

  it('useNLWorkflow rolls back extend when graph rejects additions instead of claiming success', async () => {
    const runSpy = vi.fn();
    const { result } = renderHook(() => {
      const graph = useWorkflowGraph();
      const nl = useNLWorkflow({
        graph,
        run: runSpy,
        hasFiles: true,
        provider: new FakeEmbeddingProvider(),
      });
      return { graph, nl };
    });
    await act(async () => { await result.current.graph.settled(); });

    // Inject an invalid custom graph (Data Loader -> Data Cleaner with Start edge removed)
    const { nodes, edges } = makeChain(['Data Loader', 'Data Cleaner']);
    const disconnectedEdges = edges.filter(e => e.source !== START_NODE_ID);
    await act(async () => {
      await result.current.graph.replaceGraph(nodes, disconnectedEdges);
    });

    await act(async () => {
      await result.current.nl.apply(
        {
          targets: ['1NF'],
          excluded: [],
          plan: planFor(['1NF']).plan,
          addedAsDependencies: ['Data Loader', 'Data Cleaner', 'Atomicity Checker', 'Data Type Profiler'],
          requiredBy: {},
          options: {},
          confidence: 'high',
          candidates: [],
          source: 'lexical',
        },
        { run: true, mode: 'extend' },
      );
    });

    // Must roll back to original 2 nodes and never arm or fire auto-run
    expect(result.current.graph.placedOperationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    expect(result.current.nl.canUndoBuild).toBe(false);
    expect(runSpy).not.toHaveBeenCalled();

    // Same rollback guarantee when ALL edges have been deleted (edges = [])
    await act(async () => {
      await result.current.graph.replaceGraph(nodes, []);
    });
    await act(async () => {
      await result.current.nl.apply(
        {
          targets: ['1NF'],
          excluded: [],
          plan: planFor(['1NF']).plan,
          addedAsDependencies: ['Data Loader', 'Data Cleaner', 'Atomicity Checker', 'Data Type Profiler'],
          requiredBy: {},
          options: {},
          confidence: 'high',
          candidates: [],
          source: 'lexical',
        },
        { run: true, mode: 'extend' },
      );
    });
    expect(result.current.graph.placedOperationLabels).toEqual(['Data Loader', 'Data Cleaner']);
    expect(result.current.graph.edges).toEqual([]);
    expect(result.current.nl.canUndoBuild).toBe(false);
    expect(runSpy).not.toHaveBeenCalled();
  });
});

describe('UI integration: desktop App palette & MobileWorkspace out-of-order building', () => {
  beforeAll(() => {
    (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    (globalThis as unknown as { DOMMatrixReadOnly?: unknown }).DOMMatrixReadOnly ??= class {
      m22 = 1;
    };
  });

  afterEach(() => {
    cleanup();
    window.history.pushState({}, '', '/');
  });

  it('desktop App allows clicking operations out of canonical order via the palette without errors', async () => {
    render(createElement(App));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));

    const pane = document.querySelector('.nf-tab-pane:not([hidden])') as HTMLElement;
    const palette = within(pane).getByTestId('operation-palette');
    // Each click is applied by the engine before the next one.
    const clickOp = async (name: string) => {
      const btn = within(palette).getByRole('button', { name: new RegExp(`^${name}\\.`) });
      await act(async () => {
        fireEvent.click(btn);
        await new Promise(r => setTimeout(r, 0));
      });
    };

    for (const target of [
      '4NF',
      'Report Generator',
      'ERD Generator',
      'Relation Detector',
      'Cardinality Analyzer',
      'SQL Generator',
      'Column Classifier',
    ]) {
      await clickOp(target);
    }

    // All 20 operations are now placed (counter reads 20/20)
    expect(await within(palette).findByLabelText('20 of 20 on the canvas')).toBeTruthy();
    // Every palette button is marked added
    const buttons = palette.querySelectorAll('button[data-palette-item]');
    expect(buttons.length).toBe(ALL_OPERATION_NAMES.length);
    for (const btn of buttons) {
      expect(btn.getAttribute('data-state')).toBe('added');
    }
  });

  it('MobileWorkspace toggles Column Classifier and 4NF after default Report Generator without errors', async () => {
    const messages: Array<{ text: string; error?: boolean }> = [];
    render(
      createElement(MobileWorkspace, {
        tab: { id: 'm1', title: 'Orders', autoTitle: false, color: null },
        active: true,
        say: (text: string, error?: boolean) => void messages.push({ text, error }),
        onStatus: () => {},
        onSuggestTitle: () => {},
        onWorkspaces: () => {},
        onSettings: () => {},
        onActivate: () => {},
      }),
    );

    // Switch to Pipeline screen
    fireEvent.click(screen.getByRole('button', { name: /Pipeline/ }));
    // The engine applies the default goal to the new workspace.
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /^Report Generator/ }).getAttribute('aria-checked')).toBe('true'),
    );

    // Toggle Column Classifier (order 5) and 4NF (order 14) while Report Generator (order 20) is already enabled
    const classifier = screen.getByRole('checkbox', { name: /^Column Classifier/ });
    expect(classifier.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(classifier);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Column Classifier/ }).getAttribute('aria-checked')).toBe('true'));

    const nf4 = screen.getByRole('checkbox', { name: /^4NF/ });
    expect(nf4.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(nf4);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^4NF/ }).getAttribute('aria-checked')).toBe('true'));

    // No error messages emitted by validation
    expect(messages.filter(m => m.error)).toEqual([]);
    // Both Column Classifier, BCNF (prereq of 4NF), and 4NF are now active alongside the default 16 steps = 19 steps
    expect(screen.getByRole('checkbox', { name: /^BCNF/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('checkbox', { name: /^Report Generator/ }).getAttribute('aria-checked')).toBe('true');
  });

  it('desktop App blocks Run (never invokes runEngine) when all edges are deleted or a disconnected v3 snapshot is loaded', async () => {
    const runEngineSpy = vi.spyOn(engineClient, 'runEngine').mockReturnValue({
      promise: Promise.resolve({ success: true } as any),
      cancel: () => {},
    });
    const origResizeObserver = globalThis.ResizeObserver;
    const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width: 200,
      height: 60,
      top: 0,
      left: 0,
      right: 200,
      bottom: 60,
      toJSON: () => ({}),
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 200 });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 60 });
    globalThis.ResizeObserver = class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb([{ target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      render(createElement(App));
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      const pane = document.querySelector('.nf-tab-pane:not([hidden])') as HTMLElement;
      const palette = within(pane).getByTestId('operation-palette');
      fireEvent.click(within(palette).getByRole('button', { name: /^Data Loader\./ }));
      fireEvent.click(within(palette).getByRole('button', { name: /^Data Cleaner\./ }));

      // Upload a CSV file via FilesPanel dropzone
      const csvFile = new File(['id,name\n1,Alice\n2,Bob\n'], 'users.csv', { type: 'text/csv' });
      const filesPanel = within(pane).getByTestId('files-panel');
      fireEvent.drop(filesPanel, {
        dataTransfer: { files: [csvFile], types: ['Files'] },
      });

      // Attempt to load a disconnected v3 snapshot with edges: [] via the Open workflow input
      const jsonInput = pane.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
      const disconnectedChain = makeChain(['Data Loader', 'Data Cleaner', 'Atomicity Checker']);
      const badJsonFile = new File(
        [
          JSON.stringify({
            format: SNAPSHOT_FORMAT,
            version: SNAPSHOT_VERSION,
            nodes: disconnectedChain.nodes,
            edges: [],
            nextId: 4,
            operationCount: 3,
          }),
        ],
        'disconnected.json',
        { type: 'application/json' },
      );
      fireEvent.change(jsonInput, { target: { files: [badJsonFile] } });
      await new Promise(resolve => setTimeout(resolve, 50));

      // Disconnected v3 snapshot must be rejected (still 2 of 20 on canvas, not 3)
      expect(within(palette).getByLabelText('2 of 20 on the canvas')).toBeTruthy();

      // Verify React Flow actually rendered both edges (Start -> Data Loader, Data Loader -> Data Cleaner)
      const flowCanvas = within(pane).getByTestId('flow-canvas');
      await new Promise(resolve => setTimeout(resolve, 50));
      const initialEdges = flowCanvas.querySelectorAll('.react-flow__edge');
      expect(initialEdges.length).toBe(2);

      // Select and delete EVERY rendered edge on the canvas via Backspace
      for (const edgeEl of Array.from(initialEdges)) {
        fireEvent.click(edgeEl);
        fireEvent.keyDown(document, { key: 'Backspace', code: 'Backspace' });
        fireEvent.keyUp(document, { key: 'Backspace', code: 'Backspace' });
      }
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(flowCanvas.querySelectorAll('.react-flow__edge').length).toBe(0);

      // Click Run on the disconnected all-edges-deleted canvas: must NOT invoke runEngine
      const runBtn = within(pane).getByRole('button', { name: 'Run the pipeline steps on the canvas' });
      fireEvent.click(runBtn);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(runEngineSpy).not.toHaveBeenCalled();

      // Now load a valid v3 snapshot omitting `edges` (materializes chain edges) and click Run: must invoke runEngine once
      const validOmittedEdgesFile = new File(
        [
          JSON.stringify({
            format: SNAPSHOT_FORMAT,
            version: SNAPSHOT_VERSION,
            nodes: makeChain(['Data Loader', 'Data Cleaner']).nodes,
          }),
        ],
        'valid-omitted-edges.json',
        { type: 'application/json' },
      );
      fireEvent.change(jsonInput, { target: { files: [validOmittedEdgesFile] } });
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(flowCanvas.querySelectorAll('.react-flow__edge').length).toBe(2);

      fireEvent.click(runBtn);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(runEngineSpy).toHaveBeenCalledTimes(1);
      expect(runEngineSpy.mock.calls[0][1]).toEqual(['Data Loader', 'Data Cleaner']);
    } finally {
      runEngineSpy.mockRestore();
      rectSpy.mockRestore();
      globalThis.ResizeObserver = origResizeObserver;
      if (origOffsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetWidth);
      else delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
      if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      else delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    }
  });
});
