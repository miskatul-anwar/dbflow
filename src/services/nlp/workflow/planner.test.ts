// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { renderHook, act } from '@testing-library/react';
import { OPERATIONS, ALL_OPERATION_NAMES } from '../../../config/operations';
import { useWorkflowGraph } from '../../../hooks/useWorkflowGraph';
import { validateSequence } from '../../../utils/workflowValidation';
import { planFor, PlanConflictError, prerequisitesToAdd, dependenciesMet } from './planner';

/** A canvas (the engine-owned graph) with `plan` added. */
const build = async (plan: string[]) => {
  const logs: Array<[string, string]> = [];
  const { result } = renderHook(() => useWorkflowGraph({ log: (level, msg) => void logs.push([level, msg]) }));
  await act(async () => {
    await result.current.settled();
    await result.current.addOperationsBatch(plan);
  });
  return { result, logs };
};

describe('planner', () => {
  it('1NF needs loader, cleaner, atomicity, profiler (the spec example)', () => {
    expect(planFor(['1NF']).plan).toEqual(['Data Loader', 'Data Cleaner', 'Atomicity Checker', 'Data Type Profiler', '1NF']);
  });

  it('3NF pulls in FD Miner and 2NF, not the column classifier', () => {
    const { plan, addedAsDependencies } = planFor(['3NF']);
    expect(plan).toEqual(expect.arrayContaining(['1NF', 'FD Miner', '2NF', '3NF']));
    expect(plan).not.toContain('Column Classifier');
    expect(addedAsDependencies).not.toContain('3NF');
  });

  it('multi-target is the deduplicated ordered union', () => {
    const { plan } = planFor(['SQL Generator', 'Report Generator']);
    expect(new Set(plan).size).toBe(plan.length);
    expect(plan).toEqual(expect.arrayContaining(['Relation Generator', 'Lossless Check', 'Dependency Preservation']));
  });

  it('reports a conflict instead of dropping an excluded dependency', () => {
    expect(() => planFor(['BCNF'], new Set(['3NF']))).toThrow(PlanConflictError);
  });

  it('every operation is buildable on the real canvas hook', async () => {
    for (const target of ALL_OPERATION_NAMES) {
      const { plan } = planFor([target]);
      expect(plan[plan.length - 1], target).toBe(target);
      const { result, logs } = await build(plan);
      const errors = logs.filter(l => l[0] === 'error');
      expect(errors, `${target}: ${JSON.stringify(errors)}`).toEqual([]);
      expect(result.current.placedOperationLabels, target).toEqual(plan);
    }
  });

  it('property: any subset gives a dependency-closed, ordered plan that the canvas accepts', async () => {
    await fc.assert(
      fc.asyncProperty(fc.subarray(ALL_OPERATION_NAMES, { minLength: 1 }), async targets => {
        const { plan } = planFor(targets);
        const orders = plan.map(n => OPERATIONS[n].order);
        expect([...orders].sort((a, b) => a - b)).toEqual(orders);
        for (const n of plan) for (const d of OPERATIONS[n].dependencies) expect(plan).toContain(d);
        const { result, logs } = await build(plan);
        const errors = logs.filter(l => l[0] === 'error');
        expect(errors, `${targets.join(',')}: ${JSON.stringify(errors)}`).toEqual([]);
        expect(result.current.placedOperationLabels).toEqual(plan);
        expect(validateSequence(result.current.nodes).isValid).toBe(true);
      }),
      { numRuns: 60 },
    );
  });
});

describe('palette helpers', () => {
  it('dependenciesMet reflects what is on the canvas', () => {
    expect(dependenciesMet('Data Loader', [])).toBe(true);
    expect(dependenciesMet('1NF', [])).toBe(false);
    expect(dependenciesMet('1NF', ['Data Type Profiler'])).toBe(true);
  });

  it('prerequisitesToAdd lists only what is missing, in add order, ending with the target', () => {
    expect(prerequisitesToAdd('1NF', []).add).toEqual(['Data Loader', 'Data Cleaner', 'Atomicity Checker', 'Data Type Profiler', '1NF']);
    const r = prerequisitesToAdd('1NF', ['Data Loader', 'Data Cleaner']);
    expect(r.add).toEqual(['Atomicity Checker', 'Data Type Profiler', '1NF']);
    expect(r.prerequisites).toEqual(['Atomicity Checker', 'Data Type Profiler']);
    expect(prerequisitesToAdd('Data Cleaner', ['Data Loader'])).toEqual({ add: ['Data Cleaner'], prerequisites: [] });
  });

  it('property: from ANY canvas the canvas itself can reach, clicking any operation works without errors', async () => {
    await fc.assert(
      fc.asyncProperty(fc.subarray(ALL_OPERATION_NAMES, { minLength: 0 }), fc.constantFrom(...ALL_OPERATION_NAMES), async (seed, target) => {
        // Build a valid canvas from a random set of operations (their closure, in order).
        const start = seed.length ? planFor(seed).plan : [];
        const { result, logs } = await build(start);
        if (result.current.placedOperationLabels.includes(target)) return;
        const { add } = prerequisitesToAdd(target, result.current.placedOperationLabels);
        await act(async () => {
          await result.current.addOperationsBatch(add);
        });
        const errors = logs.filter(l => l[0] === 'error');
        expect(errors, `${start.join(',')} + ${target}: ${JSON.stringify(errors)}`).toEqual([]);
        expect(result.current.placedOperationLabels).toContain(target);
      }),
      { numRuns: 80 },
    );
  });
});
