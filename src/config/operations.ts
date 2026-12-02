/**
 * The operation catalog (`crates/dbe2-core/src/workflow/operations.rs`): static data the interface shows. The app
 * loads it from the backend once, before the first render (`loadOperationsCatalog`); the browser build and tests
 * read it from the WebAssembly engine on first use.
 */
import { engine, engineReady } from '../engine';
import { call } from '../services/api/backend';
import { inTauri } from '../utils/platform';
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

function fill(catalog: WorkflowCatalog): void {
  if (loaded) return;
  Object.assign(opsTarget, catalog.operations);
  allNamesTarget.push(...catalog.allOperationNames);
  Object.assign(legacyTarget, catalog.legacyOperationNames);
  for (const op of catalog.terminalOperations) terminalTarget.add(op);
  loaded = true;
}

function ensureCatalog(): void {
  if (loaded) return;
  if (inTauri()) throw new Error('The operation catalog is not loaded yet (loadOperationsCatalog() runs at start-up).');
  fill(engine<WorkflowCatalog>('workflow.operations'));
}

/** Loads the catalog from the backend (the app does this before its first render). */
export async function loadOperationsCatalog(): Promise<void> {
  if (!loaded) fill(await call<WorkflowCatalog>('workflow.operations'));
}

if (!inTauri() && engineReady()) ensureCatalog();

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

/** Operation catalog backed by `crates/dbe2-core/src/workflow/operations.rs`. */
export const OPERATIONS: Record<string, OperationDefinition> = lazyProxy(opsTarget);

export const ALL_OPERATION_NAMES: string[] = lazyProxy(allNamesTarget);

/** Names that earlier versions used for operations. Saved pipelines and scripts that use them still work. */
export const LEGACY_OPERATION_NAMES: Record<string, string> = lazyProxy(legacyTarget);

/** Terminal output operations that cannot have outgoing connections. */
export const TERMINAL_OPERATIONS: Set<string> = lazyProxy(terminalTarget);

/** Today's name for an operation (earlier versions' names are mapped by the catalog). */
export const canonicalOperationName = (name: string): string => LEGACY_OPERATION_NAMES[name] ?? name;
