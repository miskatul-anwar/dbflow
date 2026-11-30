/**
 * Everything the results pages show, derived once from an engine result via Rust
 * (`crates/db2e-core/src/result_views.rs`). Shared by the desktop Output page and the
 * phone results screen so both always show the exact same numbers.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo } from 'react';
import { engine } from '../engine';

export interface ResultViews {
  isMultiTable: boolean;
  multiTables: any[];
  crossTableRelationships: any[];
  relationData: any[];
  relations1NF: any[];
  relations2NF: any[];
  relationsBCNF: any[];
  relations4NF: any[];
  mvds: any[];
  erdRelations: any[];
  erdContent: string;
  cardinalityAnalysis: any;
  losslessCheck: any;
  dependencyPreservation: any;
  fdData: any[];
  keyData: any;
  sqlFile: { content: string };
  reportFile: { content: string };
}

export function useResultViews(safeResults: any): ResultViews {
  return useMemo(
    () => engine<ResultViews>('result.extractViews', safeResults ?? null),
    [safeResults],
  );
}
