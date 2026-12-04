import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Cpu,
  Database,
  Download,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  Layers,
  Network,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAppSettings } from '../hooks/useAppSettings';
import {
  exportSettingsJson,
  parseSettingsJson,
  SETTINGS_PRESETS,
  type AppSettings,
  type SettingsPresetId,
} from '../services/appSettings';
import { saveFileInBackground } from '../utils/saveFile';
import { toast } from '../services/notify';
import type { SQLDialect } from '../services/api/databaseService';
import type { ErdDirection, ErdNotation } from '../services/erd/erdModel';
import type { ThemePreference } from '../theme/theme';

type CategoryId =
  | 'appearance'
  | 'erd'
  | 'ingestion'
  | 'analysis'
  | 'normalization'
  | 'sql'
  | 'performance'
  | 'learning';

interface CategoryMeta {
  id: CategoryId;
  label: string;
  description: string;
  icon: typeof Palette;
  keywords: string;
}

const CATEGORIES: CategoryMeta[] = [
  {
    id: 'appearance',
    label: 'Appearance & Workspace',
    description: 'Theme, density, minimap, and workspace safeguards.',
    icon: Palette,
    keywords: 'theme dark light system compact density minimap workspace close confirm',
  },
  {
    id: 'erd',
    label: 'ER Diagrams & Export',
    description: 'Default notation, layout orientation, and SVG/PNG export defaults.',
    icon: Network,
    keywords: 'erd diagram crow chen barker uml notation direction attributes svg png print dpi export',
  },
  {
    id: 'ingestion',
    label: 'Data Ingestion & CSV',
    description: 'Header detection for spreadsheets and multi-file merging.',
    icon: FileSpreadsheet,
    keywords: 'csv spreadsheet header preamble banner skip merge overlapping files import',
  },
  {
    id: 'analysis',
    label: 'FD Mining & Analysis',
    description: 'Sampling, near-key pruning, null semantics, determinism, and spurious-FD warnings.',
    icon: GitBranch,
    keywords: 'fd functional dependency sample exact near key ratio null semantics approximate confidence deterministic budget timeout combinations spurious coincidental',
  },
  {
    id: 'normalization',
    label: 'Normalization & Keys',
    description: 'Table naming, 4NF MVD search bounds, lossless verification, and foreign-key thresholds.',
    icon: Layers,
    keywords: 'naming model rules ai 4nf mvd multivalued lossless verify join rows foreign key fk containment score',
  },
  {
    id: 'sql',
    label: 'SQL & Code Generation',
    description: 'Target SQL dialect, indexes, drop statements, and header comments.',
    icon: Database,
    keywords: 'sql ddl sqlite postgresql mysql standard drop table index foreign key comments',
  },
  {
    id: 'performance',
    label: 'Performance & Memory',
    description: 'Low-memory mode, parallel file threads, memory budgets, and intermediate rows.',
    icon: Cpu,
    keywords: 'memory ram low parallel threads workers cpu budget intermediate rows large csv',
  },
  {
    id: 'learning',
    label: 'Learning & Teaching',
    description: 'Guided explanations and relational theory hints for students and instructors.',
    icon: GraduationCap,
    keywords: 'student teaching learning education hints theory explanations bcnf 3nf 4nf',
  },
];

interface SettingRowProps {
  id: string;
  label: string;
  description: string;
  control: React.ReactNode;
}

function SettingRow({ id, label, description, control }: SettingRowProps) {
  return (
    <div className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center">
      <div className="min-w-0 pr-2">
        <label htmlFor={id} className="block text-sm font-medium text-gray-900">
          {label}
        </label>
        <p className="mt-0.5 text-xs text-gray-600">{description}</p>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

const selectClass =
  'h-8 rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-900 focus:border-gray-400 focus:outline-none';
const numberClass =
  'h-8 w-28 rounded-lg border border-gray-200 bg-white px-2.5 text-right font-mono text-xs text-gray-900 focus:border-gray-400 focus:outline-none';

interface Props {
  onBack: () => void;
}

export default function SettingsPage({ onBack }: Props) {
  const { settings, update, applyPreset, reset } = useAppSettings();
  const [activeCategory, setActiveCategory] = useState<CategoryId>('appearance');
  const [search, setSearch] = useState('');
  const [lastPreset, setLastPreset] = useState<SettingsPresetId | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
          onBack();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const matchingCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES.filter(
      c =>
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.keywords.includes(q),
    );
  }, [search]);

  const shownCategories = search.trim()
    ? matchingCategories
    : CATEGORIES.filter(c => c.id === activeCategory);

  const handlePreset = (id: SettingsPresetId) => {
    applyPreset(id);
    setLastPreset(id);
    const meta = SETTINGS_PRESETS.find(p => p.id === id);
    if (meta) toast('info', `Applied ${meta.label} settings preset`);
  };

  const handleExport = () => {
    saveFileInBackground('dbe2-settings.json', exportSettingsJson(settings), 'application/json');
    toast('info', 'Exported settings to dbe2-settings.json');
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseSettingsJson(text);
      update(parsed);
      setLastPreset(null);
      toast('info', `Imported settings from ${file.name}`);
    } catch {
      toast('error', 'Could not read settings JSON file');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleReset = () => {
    reset();
    setLastPreset('balanced');
    toast('info', 'Settings restored to defaults');
  };

  const renderCategory = (cat: CategoryMeta) => {
    switch (cat.id) {
      case 'appearance':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-theme"
              label="Color theme"
              description="Follow your operating system or lock the interface and ER diagrams to Light or Dark mode."
              control={
                <select
                  id="set-theme"
                  value={settings.theme}
                  onChange={e => update({ theme: e.target.value as ThemePreference })}
                  className={selectClass}
                >
                  <option value="system">System default</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              }
            />
            <SettingRow
              id="set-minimap"
              label="Show ER diagram minimap"
              description="Display a corner navigation overview on multi-table ER diagrams."
              control={
                <Switch
                  id="set-minimap"
                  checked={settings.showMinimap}
                  onCheckedChange={v => update({ showMinimap: v })}
                />
              }
            />
            <SettingRow
              id="set-density"
              label="Compact density"
              description="Tighter spacing in dense result tables and inspector lists."
              control={
                <Switch
                  id="set-density"
                  checked={settings.compactDensity}
                  onCheckedChange={v => update({ compactDensity: v })}
                />
              }
            />
            <SettingRow
              id="set-confirm-close"
              label="Confirm before closing active workspaces"
              description="Prompt before discarding a workspace that has pipeline steps or a running job."
              control={
                <Switch
                  id="set-confirm-close"
                  checked={settings.confirmCloseWorkspace}
                  onCheckedChange={v => update({ confirmCloseWorkspace: v })}
                />
              }
            />
          </div>
        );

      case 'erd':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-erd-notation"
              label="Default ER notation"
              description="Notation opened first when viewing an ER diagram."
              control={
                <select
                  id="set-erd-notation"
                  value={settings.erdNotation}
                  onChange={e => update({ erdNotation: e.target.value as ErdNotation })}
                  className={selectClass}
                >
                  <option value="crow">Crow’s foot (IE)</option>
                  <option value="chen">Chen (Elmasri & Navathe)</option>
                  <option value="barker">Barker (Oracle CASE)</option>
                  <option value="uml">UML Class Diagram</option>
                </select>
              }
            />
            <SettingRow
              id="set-erd-direction"
              label="Default layout direction"
              description="Arrange parent and child entities top-to-bottom or left-to-right."
              control={
                <select
                  id="set-erd-direction"
                  value={settings.erdDirection}
                  onChange={e => update({ erdDirection: e.target.value as ErdDirection })}
                  className={selectClass}
                >
                  <option value="TB">Top to bottom</option>
                  <option value="LR">Left to right</option>
                </select>
              }
            />
            <SettingRow
              id="set-erd-attrs"
              label="Attribute visibility"
              description="Auto hides attributes on very large schemas (>12 tables or >80 columns) for fast overview."
              control={
                <select
                  id="set-erd-attrs"
                  value={settings.erdShowAttributes}
                  onChange={e =>
                    update({ erdShowAttributes: e.target.value as AppSettings['erdShowAttributes'] })
                  }
                  className={selectClass}
                >
                  <option value="auto">Automatic</option>
                  <option value="always">Always show</option>
                  <option value="never">Entity overview only</option>
                </select>
              }
            />
            <SettingRow
              id="set-erd-export-theme"
              label="Default SVG/PNG export theme"
              description="Use Print B&W for crisp black-on-white diagrams in IEEE/ACM papers and theses."
              control={
                <select
                  id="set-erd-export-theme"
                  value={settings.erdExportTheme}
                  onChange={e =>
                    update({ erdExportTheme: e.target.value as AppSettings['erdExportTheme'] })
                  }
                  className={selectClass}
                >
                  <option value="match">Match UI theme</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                  <option value="print">Print / Paper B&W</option>
                </select>
              }
            />
            <SettingRow
              id="set-erd-png-scale"
              label="PNG export resolution"
              description="Scale multiplier for rasterized PNG downloads."
              control={
                <select
                  id="set-erd-png-scale"
                  value={String(settings.erdPngScale)}
                  onChange={e => update({ erdPngScale: Number(e.target.value) === 3 ? 3 : 2 })}
                  className={selectClass}
                >
                  <option value="2">2× (Standard HiDPI)</option>
                  <option value="3">3× (Publication Print)</option>
                </select>
              }
            />
          </div>
        );

      case 'ingestion':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-skip-preamble"
              label="Auto-skip spreadsheet title & banner rows"
              description="Detect and skip leading metadata/banner rows before the actual CSV header row (e.g. Excel exports)."
              control={
                <Switch
                  id="set-skip-preamble"
                  checked={settings.skipPreambleRows}
                  onCheckedChange={v => update({ skipPreambleRows: v })}
                />
              }
            />
            <SettingRow
              id="set-merge-overlap"
              label="Merge overlapping CSV exports"
              description="Combine input files that share identical columns and overlapping rows into a single table before analysis."
              control={
                <Switch
                  id="set-merge-overlap"
                  checked={settings.mergeOverlappingFiles}
                  onCheckedChange={v => update({ mergeOverlappingFiles: v })}
                />
              }
            />
          </div>
        );

      case 'analysis':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-max-lhs"
              label="Max determinant size (LHS)"
              description="Maximum number of columns on the left-hand side of a mined functional dependency (1–6)."
              control={
                <input
                  id="set-max-lhs"
                  type="number"
                  min={1}
                  max={6}
                  value={settings.maxLhsSize}
                  onChange={e => update({ maxLhsSize: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-fd-sample"
              label="FD sampling row count (0 = exact full scan)"
              description="Rows sampled to propose candidate FDs before full-table verification. Set to 0 for complete exact mining."
              control={
                <input
                  id="set-fd-sample"
                  type="number"
                  min={0}
                  max={500000}
                  step={1000}
                  value={settings.fdSampleSize}
                  onChange={e => update({ fdSampleSize: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-near-key"
              label="Near-key pruning ratio (1.00 = off)"
              description="Skip non-unique determinants above this distinct-value ratio on tables of 200+ rows. Set 1.00 for exhaustive research runs."
              control={
                <input
                  id="set-near-key"
                  type="number"
                  min={0.5}
                  max={1}
                  step={0.05}
                  value={settings.nearKeyRatio}
                  onChange={e => update({ nearKeyRatio: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-null-sem"
              label="NULL comparison semantics"
              description="Choose whether two NULLs count as equal (classic TANE) or distinct values (SQL semantics)."
              control={
                <select
                  id="set-null-sem"
                  value={settings.fdNullSemantics}
                  onChange={e =>
                    update({ fdNullSemantics: e.target.value as 'equal' | 'distinct' })
                  }
                  className={selectClass}
                >
                  <option value="equal">Equal (NULL = NULL)</option>
                  <option value="distinct">Distinct (SQL NULL ≠ NULL)</option>
                </select>
              }
            />
            <SettingRow
              id="set-complete-det"
              label="Complete determinants only"
              description="Exclude columns containing missing/NULL values from serving as FD determinants."
              control={
                <Switch
                  id="set-complete-det"
                  checked={settings.completeDeterminantsOnly}
                  onCheckedChange={v => update({ completeDeterminantsOnly: v })}
                />
              }
            />
            <SettingRow
              id="set-approx-fds"
              label="Use approximate FDs for schema synthesis"
              description="Off by default: only 100% exact FDs shape keys and normal forms. Enable to tolerate dirty rows."
              control={
                <Switch
                  id="set-approx-fds"
                  checked={settings.acceptApproximateFDs}
                  onCheckedChange={v => update({ acceptApproximateFDs: v })}
                />
              }
            />
            <SettingRow
              id="set-min-conf"
              label="Minimum approximate FD confidence"
              description="Threshold (0.50–1.00) for reporting approximate dependencies in the FD table."
              control={
                <input
                  id="set-min-conf"
                  type="number"
                  min={0.5}
                  max={1}
                  step={0.05}
                  value={settings.minFdConfidence}
                  onChange={e => update({ minFdConfidence: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-det-budget"
              label="Deterministic FD search budget"
              description="Stop FD mining by evaluated combination count instead of wall-clock time so results are 100% reproducible across hardware."
              control={
                <Switch
                  id="set-det-budget"
                  checked={settings.deterministicFdBudget}
                  onCheckedChange={v => update({ deterministicFdBudget: v })}
                />
              }
            />
            {settings.deterministicFdBudget ? (
              <SettingRow
                id="set-max-combos"
                label="Max FD combinations evaluated"
                description="Deterministic step cap per table when deterministic budget is enabled."
                control={
                  <input
                    id="set-max-combos"
                    type="number"
                    min={10000}
                    max={10000000}
                    step={50000}
                    value={settings.maxFdCombinations}
                    onChange={e => update({ maxFdCombinations: Number(e.target.value) })}
                    className={numberClass}
                  />
                }
              />
            ) : (
              <SettingRow
                id="set-fd-timeout"
                label="FD mining time budget (ms, 0 = unlimited)"
                description="Wall-clock budget per table before FD lattice exploration stops cleanly."
                control={
                  <input
                    id="set-fd-timeout"
                    type="number"
                    min={0}
                    max={600000}
                    step={5000}
                    value={settings.timeoutMs}
                    onChange={e => update({ timeoutMs: Number(e.target.value) })}
                    className={numberClass}
                  />
                }
              />
            )}
            <SettingRow
              id="set-flag-spurious"
              label="Flag potentially coincidental FDs"
              description="Highlight high-uniqueness or small-table FDs in Results so analysts and students can judge plausibility."
              control={
                <Switch
                  id="set-flag-spurious"
                  checked={settings.flagSpuriousFds}
                  onCheckedChange={v => update({ flagSpuriousFds: v })}
                />
              }
            />
          </div>
        );

      case 'normalization':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-naming-mode"
              label="Relation naming strategy"
              description="On-device model (SmolLM2) suggests semantic table names; Rule-based naming strips prefixes instantly with zero model overhead."
              control={
                <select
                  id="set-naming-mode"
                  value={settings.namingMode}
                  onChange={e => update({ namingMode: e.target.value as 'model' | 'rules' })}
                  className={selectClass}
                >
                  <option value="model">On-device AI model</option>
                  <option value="rules">Instant key rules</option>
                </select>
              }
            />
            <SettingRow
              id="set-mvd-cols"
              label="4NF MVD search max columns"
              description="Largest relation width scanned for multivalued dependencies (default 24, up from 16)."
              control={
                <input
                  id="set-mvd-cols"
                  type="number"
                  min={6}
                  max={36}
                  value={settings.mvdMaxAttributes}
                  onChange={e => update({ mvdMaxAttributes: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-mvd-timeout"
              label="4NF MVD time budget (ms)"
              description="Per-relation time budget for exact MVD discovery."
              control={
                <input
                  id="set-mvd-timeout"
                  type="number"
                  min={1000}
                  max={120000}
                  step={1000}
                  value={settings.mvdTimeoutMs}
                  onChange={e => update({ mvdTimeoutMs: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-lossless-rows"
              label="Lossless instance verification row limit"
              description="Maximum table rows checked directly on data (streaming absorption checks up to 2M+ rows in O(N))."
              control={
                <input
                  id="set-lossless-rows"
                  type="number"
                  min={10000}
                  max={10000000}
                  step={100000}
                  value={settings.losslessVerifyMaxRows}
                  onChange={e => update({ losslessVerifyMaxRows: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-fk-cont"
              label="Cross-table FK minimum containment"
              description="Fraction of non-null child values that must exist in the parent key (default 0.95)."
              control={
                <input
                  id="set-fk-cont"
                  type="number"
                  min={0.5}
                  max={1}
                  step={0.05}
                  value={settings.fkMinContainment}
                  onChange={e => update({ fkMinContainment: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-fk-score"
              label="Cross-table FK minimum confidence score"
              description="Combined containment, name, coverage, and type threshold for accepting a foreign key (default 0.70)."
              control={
                <input
                  id="set-fk-score"
                  type="number"
                  min={0.4}
                  max={0.95}
                  step={0.05}
                  value={settings.fkMinScore}
                  onChange={e => update({ fkMinScore: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
          </div>
        );

      case 'sql':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-sql-dialect"
              label="Default SQL dialect"
              description="Target DBMS for generated CREATE TABLE statements and data types."
              control={
                <select
                  id="set-sql-dialect"
                  value={settings.sqlDialect}
                  onChange={e => update({ sqlDialect: e.target.value as SQLDialect })}
                  className={selectClass}
                >
                  <option value="sqlite">SQLite</option>
                  <option value="postgresql">PostgreSQL</option>
                  <option value="mysql">MySQL</option>
                  <option value="ansi">Standard SQL (ANSI)</option>
                </select>
              }
            />
            <SettingRow
              id="set-sql-drop"
              label="Emit DROP TABLE IF EXISTS"
              description="Prefix each table definition with a safe drop statement for repeatable migrations."
              control={
                <Switch
                  id="set-sql-drop"
                  checked={settings.sqlIncludeDropTable}
                  onCheckedChange={v => update({ sqlIncludeDropTable: v })}
                />
              }
            />
            <SettingRow
              id="set-sql-indexes"
              label="Generate foreign-key indexes"
              description="Add CREATE INDEX statements on every foreign-key column set for faster joins."
              control={
                <Switch
                  id="set-sql-indexes"
                  checked={settings.sqlIncludeFkIndexes}
                  onCheckedChange={v => update({ sqlIncludeFkIndexes: v })}
                />
              }
            />
            <SettingRow
              id="set-sql-comments"
              label="Include descriptive SQL comments"
              description="Emit schema summary and generation headers in exported SQL files."
              control={
                <Switch
                  id="set-sql-comments"
                  checked={settings.sqlIncludeComments}
                  onCheckedChange={v => update({ sqlIncludeComments: v })}
                />
              }
            />
          </div>
        );

      case 'performance':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-low-mem"
              label="Low-memory mode"
              description="Reduces peak RAM on large multi-file CSVs by analyzing one file at a time and dropping intermediate rows early."
              control={
                <Switch
                  id="set-low-mem"
                  checked={settings.lowMemoryMode}
                  onCheckedChange={v => update({ lowMemoryMode: v })}
                />
              }
            />
            <SettingRow
              id="set-parallel"
              label="Parallel multi-file processing"
              description="Analyze multiple input CSVs concurrently on desktop CPU cores."
              control={
                <Switch
                  id="set-parallel"
                  checked={settings.enableParallelProcessing}
                  onCheckedChange={v => update({ enableParallelProcessing: v })}
                />
              }
            />
            <SettingRow
              id="set-max-files"
              label="Max parallel files (0 = auto)"
              description="Limit concurrent file workers to balance throughput against RAM consumption."
              control={
                <input
                  id="set-max-files"
                  type="number"
                  min={0}
                  max={32}
                  value={settings.maxParallelFiles}
                  onChange={e => update({ maxParallelFiles: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-mem-budget"
              label="Memory budget in MB (0 = auto)"
              description="Target RAM ceiling used by the parallel file scheduler before queuing additional files."
              control={
                <input
                  id="set-mem-budget"
                  type="number"
                  min={0}
                  max={131072}
                  step={512}
                  value={settings.memoryBudgetMb}
                  onChange={e => update({ memoryBudgetMb: Number(e.target.value) })}
                  className={numberClass}
                />
              }
            />
            <SettingRow
              id="set-keep-inter"
              label="Retain intermediate 2NF rows on large tables"
              description="Keep full 2NF row copies in memory for export on huge inputs (uses more RAM)."
              control={
                <Switch
                  id="set-keep-inter"
                  checked={settings.keepIntermediateRows}
                  onCheckedChange={v => update({ keepIntermediateRows: v })}
                />
              }
            />
          </div>
        );

      case 'learning':
        return (
          <div className="divide-y divide-gray-200">
            <SettingRow
              id="set-teaching-mode"
              label="Student & Teaching mode"
              description="Show guided callouts explaining why each normal form split occurred and what BCNF/4NF trade-offs mean."
              control={
                <Switch
                  id="set-teaching-mode"
                  checked={settings.teachingMode}
                  onCheckedChange={v => update({ teachingMode: v })}
                />
              }
            />
            <SettingRow
              id="set-theory-notes"
              label="Show relational theory notes"
              description="Include definitions of functional dependencies, candidate keys, chase proofs, and dependency preservation."
              control={
                <Switch
                  id="set-theory-notes"
                  checked={settings.showTheoryExplanations}
                  onCheckedChange={v => update({ showTheoryExplanations: v })}
                />
              }
            />
            <div className="pt-4">
              <div className="flex items-start gap-2.5 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
                <BookOpen className="mt-0.5 size-4 shrink-0 text-teal-700" aria-hidden />
                <p>
                  Tip: Switch to the <strong className="font-medium text-gray-900">Student</strong> preset above to pair
                  Chen textbook diagrams with teaching explanations and instant rule-based naming, or use{' '}
                  <strong className="font-medium text-gray-900">Researcher</strong> for deterministic, full-scan FD
                  experiments.
                </p>
              </div>
            </div>
          </div>
        );
    }
  };

  return (
    <div
      className="nf-shell nf-output-page"
      style={{ ['--nf-palette-width' as string]: '248px' }}
    >
      {/* Header Card */}
      <header className="nf-header justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft aria-hidden /> Back
          </Button>
          <div className="h-4 w-px bg-gray-200" aria-hidden />
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-gray-900">Settings</h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="Import settings JSON"
            onChange={e => void handleImport(e.target.files?.[0])}
          />
          <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload aria-hidden /> Import
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExport}>
            <Download aria-hidden /> Export
          </Button>
          <Button variant="ghost" size="sm" onClick={handleReset}>
            <RotateCcw aria-hidden /> Reset defaults
          </Button>
        </div>
      </header>

      {/* Left category sidebar + right scrollable panels (direct grid children of .nf-shell) */}
      <aside aria-label="Settings categories" className="nf-palette flex flex-col overflow-hidden p-3">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-500" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search settings…"
            aria-label="Search settings"
            className="h-8 w-full rounded-lg border border-gray-200 bg-white pl-8 pr-2.5 text-xs text-gray-900 placeholder:text-gray-500 focus:border-gray-400 focus:outline-none"
          />
        </div>

        <nav aria-label="Settings sections" className="flex-1 space-y-1 overflow-y-auto">
          {CATEGORIES.map(cat => {
            const Icon = cat.icon;
            const selected = !search.trim() && activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSearch('');
                  setActiveCategory(cat.id);
                }}
                aria-current={selected ? 'page' : undefined}
                className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium transition-colors ${
                  selected
                    ? 'bg-gray-100 text-gray-900'
                    : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <Icon className="size-4 shrink-0 text-gray-500" aria-hidden />
                <span className="truncate">{cat.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="nf-canvas-panel">
        <div className="min-h-0 flex-1 overflow-y-auto p-6" role="region" aria-label="Settings options" tabIndex={0}>
          <div className="mx-auto max-w-3xl space-y-6">
            {/* Quick Role Presets */}
            <section
              aria-label="Role presets"
              className="rounded-lg border border-gray-200 bg-white p-4"
            >
              <div className="mb-2.5 flex items-center gap-2">
                <Sparkles className="size-4 text-teal-700" aria-hidden />
                <h2 className="text-sm font-semibold text-gray-900">Quick profiles</h2>
                <span className="text-xs text-gray-600">One-click configurations tailored to your workflow</span>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Settings presets">
                {SETTINGS_PRESETS.map(p => (
                  <Button
                    key={p.id}
                    size="sm"
                    variant={lastPreset === p.id ? 'primary' : 'secondary'}
                    onClick={() => handlePreset(p.id)}
                    title={p.description}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              <p className="mt-2.5 text-xs text-gray-600">
                {lastPreset
                  ? SETTINGS_PRESETS.find(p => p.id === lastPreset)?.description
                  : 'All changes save automatically and apply across every workspace and output page.'}
              </p>
            </section>

            {/* Category Cards */}
            {shownCategories.length === 0 ? (
              <div className="rounded-lg border border-gray-200 bg-white p-8 text-center text-sm text-gray-600">
                No settings match “{search}”.
              </div>
            ) : (
              shownCategories.map(cat => {
                const Icon = cat.icon;
                return (
                  <section
                    key={cat.id}
                    aria-labelledby={`heading-${cat.id}`}
                    className="rounded-lg border border-gray-200 bg-white p-5"
                  >
                    <div className="mb-3 flex items-start gap-2.5 border-b border-gray-200 pb-3">
                      <Icon className="mt-0.5 size-4 shrink-0 text-teal-700" aria-hidden />
                      <div>
                        <h2 id={`heading-${cat.id}`} className="text-sm font-semibold text-gray-900">
                          {cat.label}
                        </h2>
                        <p className="mt-0.5 text-xs text-gray-600">{cat.description}</p>
                      </div>
                    </div>
                    {renderCategory(cat)}
                  </section>
                );
              })
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
