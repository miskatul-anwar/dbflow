/**
 * Everything the results pages show, prepared by the engine (`crates/dbe2-core/src/result_views.rs`, served by
 * `services/api/resultViews.ts`). Shared by the desktop Output page and the phone results screen so both always show
 * the exact same numbers.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import { loadResultViews } from '../services/api/resultViews';
import type { FdAssessmentSummary } from '../types';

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
  fdSummary?: FdAssessmentSummary;
  keyData: any;
  sqlFile: { content: string };
  reportFile: { content: string };
}

export type ResultViewsState =
  | { status: 'loading' }
  | { status: 'ready'; views: ResultViews }
  | { status: 'error'; message: string };

/** The views of `result`, asked of the engine; `loading` until they arrive (show placeholders meanwhile). */
export function useResultViews(result: any): ResultViewsState {
  const [state, setState] = useState<{ for: unknown; value: ResultViewsState }>({
    for: undefined,
    value: { status: 'loading' },
  });
  useEffect(() => {
    if (!result) return;
    let cancelled = false;
    loadResultViews(result).then(
      views => !cancelled && setState({ for: result, value: { status: 'ready', views } }),
      e => !cancelled && setState({ for: result, value: { status: 'error', message: (e as Error)?.message ?? String(e) } }),
    );
    return () => {
      cancelled = true;
    };
  }, [result]);
  // A state left over from a previous result never shows under a new one.
  return state.for === result ? state.value : { status: 'loading' };
}
