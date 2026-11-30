import { engine, engineReady } from '../engine';
import type { OperationDefinition } from '../types';

interface WorkflowCatalog {
  operations: Record<string, OperationDefinition>;
  allOperationNames: string[];
  legacyOperationNames: Record<string, string>;
  terminalOperations: string[];
  normalizationNodes: string[];
}

let loaded = false;
const opsTarget: Record<string, OperationDefinition> = {};
const allNamesTarget: string[] = [];
const legacyTarget: Record<string, string> = {};
const terminalTarget = new Set<string>();

function ensureCatalog(): void {
  if (loaded) return;
  const catalog = engine<WorkflowCatalog>('workflow.operations');
  Object.assign(opsTarget, catalog.operations);
  allNamesTarget.push(...catalog.allOperationNames);
  Object.assign(legacyTarget, catalog.legacyOperationNames);
  for (const op of catalog.terminalOperations) terminalTarget.add(op);
  loaded = true;
}

if (engineReady()) ensureCatalog();

function lazyProxy<T extends object>(target: T): T {
  return new Proxy(target, {
    get(t, prop) {
      ensureCatalog();
      const value = Reflect.get(t, prop, t);
      return typeof value === 'function' ? value.bind(t) : value;
    },
    has(t, prop) {
      ensureCatalog();
      return Reflect.has(t, prop);
    },
    ownKeys(t) {
      ensureCatalog();
      return Reflect.ownKeys(t);
    },
    getOwnPropertyDescriptor(t, prop) {
      ensureCatalog();
      return Reflect.getOwnPropertyDescriptor(t, prop);
    },
  });
}

/** Operation catalog backed by `crates/db2e-core/src/workflow/operations.rs`. */
export const OPERATIONS: Record<string, OperationDefinition> = lazyProxy(opsTarget);

export const ALL_OPERATION_NAMES: string[] = lazyProxy(allNamesTarget);

/** Names that earlier versions used for operations. Saved pipelines and scripts that use them still work. */
export const LEGACY_OPERATION_NAMES: Record<string, string> = lazyProxy(legacyTarget);

/** Terminal output operations that cannot have outgoing connections. */
export const TERMINAL_OPERATIONS: Set<string> = lazyProxy(terminalTarget);

export const canonicalOperationName = (name: string): string =>
  engine<string>('workflow.canonicalName', name);
