import { Fragment, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { GitBranch, ArrowRight, ChevronRight, ChevronDown, Info, Search, X, AlertTriangle, GraduationCap } from 'lucide-react';
import { FunctionalDependency } from '../../types';
import { Button } from '@/components/ui/button';
import { StatCard } from './StatCard';
import { useAppSettings } from '../../hooks/useAppSettings';

/** Heuristic warning for FDs that may hold only by coincidence on small or wide tables. */
export function spuriousRiskReason(fd: FunctionalDependency & { table?: string }, rowCount?: number): string | null {
  const lhsLen = Array.isArray(fd.lhs) ? fd.lhs.length : 1;
  const cov = fd.coverage ?? 0;
  if (rowCount !== undefined && rowCount > 0 && rowCount < 100 && lhsLen >= 2) {
    return `Composite determinant (${lhsLen} columns) on a small table (${rowCount} rows) may hold by chance.`;
  }
  if (cov >= 0.85 && cov < 1.0 && lhsLen >= 2) {
    return `Determinant is ${(cov * 100).toFixed(0)}% unique across rows; verify this reflects a real domain rule rather than coincidental uniqueness.`;
  }
  if (lhsLen >= 3 && cov >= 0.75) {
    return `Wide determinant (${lhsLen} columns) with high group uniqueness (${(cov * 100).toFixed(0)}%); inspect before relying on it for schema splits.`;
  }
  return null;
}

/** The analysis for one dependency; rendered directly under the row it belongs to. */
function DependencyAnalysis({
  fd,
  spuriousWarning,
  showTheory,
}: {
  fd: FunctionalDependency;
  spuriousWarning: string | null;
  showTheory: boolean;
}) {
  return (
      <div className="p-6">
        <h4 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <Info className="w-4 h-4" /> Dependency Analysis
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-gray-700">Unique Groups:</span>
              <span className="bg-blue-100 text-blue-800 px-2 py-1 rounded text-xs">
                {fd.uniqueGroups || 'N/A'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium text-gray-700">Violations:</span>
              <span className="bg-red-100 text-red-800 px-2 py-1 rounded text-xs">
                {fd.violations || 0}
              </span>
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-gray-700">LHS Size:</span>
              <span className="bg-purple-100 text-purple-800 px-2 py-1 rounded text-xs">
                {Array.isArray(fd.lhs) ? fd.lhs.length : 1}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium text-gray-700">Minimality:</span>
              <span className="bg-green-100 text-green-800 px-2 py-1 rounded text-xs">Verified</span>
            </div>
          </div>
        </div>
        {spuriousWarning && (
          <div role="note" className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              <span className="font-semibold">Plausibility check:</span> {spuriousWarning}
            </div>
          </div>
        )}
        <div className="mt-4 p-3 bg-white rounded-lg border border-gray-200">
          <span className="font-medium text-gray-700">Interpretation:</span>
          <p className="text-gray-600 mt-1">
            {(fd.confidence || 0) > 0.98
              ? 'This dependency is highly reliable and recommended for normalization. It shows a strong deterministic relationship between the left-hand side attributes and the right-hand side attribute.'
              : (fd.confidence || 0) > 0.90
              ? 'This dependency has moderate confidence and may be useful for normalization. Consider reviewing the violations to understand data quality issues.'
              : 'This dependency has low confidence and should be reviewed carefully. High violation count suggests potential data quality issues or complex relationships.'}
          </p>
          {showTheory && (
            <p className="mt-2 border-t border-gray-100 pt-2 text-xs text-gray-600">
              In relational theory, <span className="font-mono">X → Y</span> means any two tuples agreeing on <span className="font-mono">X</span> must agree on <span className="font-mono">Y</span>. Exact FDs (100% confidence) drive candidate key discovery and 2NF/3NF/BCNF decomposition.
            </p>
          )}
        </div>
      </div>
  );
}

type Quality = 'all' | 'high' | 'medium' | 'low';
const PAGE = 50;
const level = (c: number | undefined): Exclude<Quality, 'all'> => ((c || 0) > 0.98 ? 'high' : (c || 0) > 0.9 ? 'medium' : 'low');

/** `fdData` entries may carry the `table` they were mined from (multi-table runs). */
export const SMALL_TABLE_ROWS = 100;

export function FunctionalDependenciesSection({
  fdData,
  tableRows,
  singleTableRows,
}: {
  fdData: Array<FunctionalDependency & { table?: string }>;
  /** Row count per table, so the page can warn about dependencies mined from very small tables. */
  tableRows?: Record<string, number>;
  /** Row count for single-table runs so small-table plausibility warnings apply there too. */
  singleTableRows?: number;
}) {
  const { settings } = useAppSettings();
  const [expandedFD, setExpandedFD] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [quality, setQuality] = useState<Quality>('all');
  const [shown, setShown] = useState(PAGE);

  const hasTables = fdData.some(f => f.table);
  const smallTables = Object.entries(tableRows ?? {}).filter(([name, rows]) => rows < SMALL_TABLE_ROWS && fdData.some(f => f.table === name));
  const smallCount = fdData.filter(f => f.table && smallTables.some(([n]) => n === f.table)).length;
  // Keep the original index so an open analysis stays attached to its row while filtering.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return fdData
      .map((fd, index) => ({ fd, index }))
      .filter(({ fd }) => {
        if (quality !== 'all' && level(fd.confidence) !== quality) return false;
        if (!q) return true;
        const text = `${Array.isArray(fd.lhs) ? fd.lhs.join(' ') : fd.lhs} ${fd.rhs} ${fd.table ?? ''}`.toLowerCase();
        return text.includes(q);
      });
  }, [fdData, query, quality]);
  const visible = filtered.slice(0, shown);

  if (!fdData || fdData.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500">
        <GitBranch className="w-12 h-12 mx-auto mb-4 text-gray-300" />
        <p>No functional dependencies discovered</p>
      </div>
    );
  }

  const highConfFDs = fdData.filter(fd => (fd.confidence || 0) > 0.98);
  const mediumConfFDs = fdData.filter(fd => (fd.confidence || 0) > 0.90 && (fd.confidence || 0) <= 0.98);
  const lowConfFDs = fdData.filter(fd => (fd.confidence || 0) <= 0.90);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <StatCard label="High confidence (>98%)" value={highConfFDs.length} tone="good" />
        <StatCard label="Medium confidence (90-98%)" value={mediumConfFDs.length} tone="watch" />
        <StatCard label="Low confidence (<90%)" value={lowConfFDs.length} tone="bad" />
      </div>

      {settings.teachingMode && (
        <div role="note" className="flex gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-700">
          <GraduationCap className="mt-0.5 size-4 shrink-0 text-teal-700" aria-hidden />
          <p>
            <strong className="font-semibold text-gray-900">Teaching note:</strong> Only exact (100% confidence) functional dependencies are used for candidate keys and normal forms. Approximate FDs highlight rows with data-entry inconsistencies; expand any row to inspect violations and plausibility.
          </p>
        </div>
      )}

      {smallTables.length > 0 && (
        <div role="note" className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            {smallCount} of these dependencies come from {smallTables.length === 1 ? 'a table' : `${smallTables.length} tables`} with fewer than {SMALL_TABLE_ROWS} rows (
            {smallTables.map(([n, r]) => `${n}: ${r}`).join(', ')}). With so few rows, a dependency can hold by chance, so treat those as candidates to check, not as rules.
          </p>
        </div>
      )}

      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-gray-50 px-5 py-3">
          <h3 className="text-sm font-semibold text-gray-900">
            Discovered dependencies{' '}
            <span className="font-normal text-gray-500">
              {filtered.length === fdData.length ? fdData.length : `${filtered.length} of ${fdData.length}`}
            </span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Filter by confidence">
              {(['all', 'high', 'medium', 'low'] as const).map(q => (
                <button
                  key={q}
                  type="button"
                  aria-pressed={quality === q}
                  onClick={() => {
                    setQuality(q);
                    setShown(PAGE);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                    quality === q ? 'bg-teal-700 text-white' : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
            <label className="relative">
              <span className="sr-only">Search dependencies</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-500" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={e => {
                  setQuery(e.target.value);
                  setShown(PAGE);
                }}
                placeholder="Search columns…"
                className="h-8 w-56 rounded-lg border border-gray-200 bg-white pl-8 pr-7 text-sm text-gray-900 placeholder:text-gray-500 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-500 hover:text-gray-700">
                  <X className="size-3.5" />
                </button>
              )}
            </label>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full table-auto">
            <thead className="bg-gray-50">
              <tr>
                {hasTables && <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Table</th>}
                <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Dependency</th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Confidence</th>
                <th className="hidden px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider xl:table-cell">Coverage</th>
                <th className="hidden px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider lg:table-cell">Quality</th>
                <th className="w-px px-4 py-2.5"><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {visible.map(({ fd, index }) => {
                const lhsStr = Array.isArray(fd.lhs) ? fd.lhs.join(', ') : fd.lhs || 'Unknown';
                const rhsStr = fd.rhs || 'Unknown';
                const confidence = ((fd.confidence || 0) * 100).toFixed(2);
                const coverage = ((fd.coverage || 0) * 100).toFixed(2);
                const qualityLevel = (fd.confidence || 0) > 0.98 ? 'High' : (fd.confidence || 0) > 0.90 ? 'Medium' : 'Low';
                const qualityColor = (fd.confidence || 0) > 0.98 ? 'text-green-800 bg-green-100' : (fd.confidence || 0) > 0.90 ? 'text-yellow-800 bg-yellow-100' : 'text-red-800 bg-red-100';
                const riskReason = settings.flagSpuriousFds
                  ? spuriousRiskReason(fd, fd.table ? tableRows?.[fd.table] : singleTableRows)
                  : null;

                return (
                  <Fragment key={index}>
                  <tr className={`transition-colors ${expandedFD === index ? 'bg-teal-50/40' : 'hover:bg-gray-50'}`}>
                    {hasTables && <td className="px-4 py-2.5 text-sm text-gray-500">{fd.table}</td>}
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-gray-900">
                        <span className="font-mono">{lhsStr}</span>
                        <ArrowRight className="w-4 h-4 text-gray-500" />
                        <span className="font-mono">{rhsStr}</span>
                        {riskReason && (
                          <span
                            title={riskReason}
                            className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
                          >
                            <AlertTriangle className="size-3" aria-hidden /> Check plausibility
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-sm tabular-nums text-gray-900">{confidence}%</td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-sm tabular-nums text-gray-900 xl:table-cell">{coverage}%</td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 lg:table-cell">
                      <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${qualityColor}`}>
                        {qualityLevel}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right text-sm text-gray-500">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={expandedFD === index}
                        onClick={() => setExpandedFD(expandedFD === index ? null : index)}
                      >
                        {expandedFD === index ? <ChevronDown /> : <ChevronRight />}
                        {expandedFD === index ? 'Hide' : 'View'}
                      </Button>
                    </td>
                  </tr>
                  <AnimatePresence initial={false}>
                    {expandedFD === index && (
                      <tr>
                        <td colSpan={hasTables ? 6 : 5} className="p-0">
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden border-y border-gray-200 bg-gray-50"
                          >
                            <DependencyAnalysis
                              fd={fd}
                              spuriousWarning={riskReason}
                              showTheory={settings.teachingMode || settings.showTheoryExplanations}
                            />
                          </motion.div>
                        </td>
                      </tr>
                    )}
                  </AnimatePresence>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && (
          <p className="px-5 py-8 text-center text-sm text-gray-500">No dependencies match “{query}”{quality !== 'all' ? ` at ${quality} confidence` : ''}.</p>
        )}
        {filtered.length > visible.length && (
          <div className="flex items-center justify-between border-t border-gray-100 bg-gray-50 px-5 py-3 text-sm text-gray-600">
            <span>Showing {visible.length} of {filtered.length}</span>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, filtered.length - visible.length)} more</Button>
              <Button size="sm" variant="ghost" onClick={() => setShown(filtered.length)}>Show all</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
