import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  Cpu,
  Database,
  Download,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  Monitor,
  Moon,
  Layers,
  Network,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Upload,
} from 'lucide-react';
import { Button, IconButton } from '@/components/ui/button';
import { Input, NumberField } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SimpleSelect } from '@/components/ui/select';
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
    label: 'Appearance',
    description: 'Light or dark theme, density, minimap, and workspace safeguards.',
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
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        // Escape inside an open dropdown closes the dropdown, not the page.
        const inPopup = !!target?.closest?.('[role="listbox"], [data-radix-popper-content-wrapper]');
        if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA' && !inPopup && !e.defaultPrevented) {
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
                <SegmentedControl
                  id="set-theme"
                  label="Color theme"
                  value={settings.theme}
                  onValueChange={v => update({ theme: v })}
                  options={[
                    { value: 'system', label: 'System', icon: <Monitor aria-hidden /> },
                    { value: 'light', label: 'Light', icon: <Sun aria-hidden /> },
                    { value: 'dark', label: 'Dark', icon: <Moon aria-hidden /> },
                  ]}
                />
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
                <SimpleSelect
                  id="set-erd-notation"
                  value={settings.erdNotation}
                  onValueChange={v => update({ erdNotation: v as ErdNotation })}
                  options={[
                    { value: 'crow', label: 'Crow’s foot (IE)' },
                    { value: 'chen', label: 'Chen (Elmasri & Navathe)' },
                    { value: 'barker', label: 'Barker (Oracle CASE)' },
                    { value: 'uml', label: 'UML Class Diagram' },
                  ]}
                />
              }
            />
            <SettingRow
              id="set-erd-direction"
              label="Default layout direction"
              description="Arrange parent and child entities top-to-bottom or left-to-right."
              control={
                <SimpleSelect
                  id="set-erd-direction"
                  value={settings.erdDirection}
                  onValueChange={v => update({ erdDirection: v as ErdDirection })}
                  options={[
                    { value: 'TB', label: 'Top to bottom' },
                    { value: 'LR', label: 'Left to right' },
                  ]}
                />
              }
            />
            <SettingRow
              id="set-erd-attrs"
              label="Attribute visibility"
              description="Auto hides attributes on very large schemas (>12 tables or >80 columns) for fast overview."
              control={
                <SimpleSelect
                  id="set-erd-attrs"
                  value={settings.erdShowAttributes}
                  onValueChange={v => update({ erdShowAttributes: v as AppSettings['erdShowAttributes'] })}
                  options={[
                    { value: 'auto', label: 'Automatic' },
                    { value: 'always', label: 'Always show' },
                    { value: 'never', label: 'Entity overview only' },
                  ]}
                />
              }
            />
            <SettingRow
              id="set-erd-export-theme"
              label="Default SVG/PNG export theme"
              description="Use Print B&W for crisp black-on-white diagrams in IEEE/ACM papers and theses."
              control={
                <SimpleSelect
                  id="set-erd-export-theme"
                  value={settings.erdExportTheme}
                  onValueChange={v => update({ erdExportTheme: v as AppSettings['erdExportTheme'] })}
                  options={[
                    { value: 'match', label: 'Match UI theme' },
                    { value: 'light', label: 'Light' },
                    { value: 'dark', label: 'Dark' },
                    { value: 'print', label: 'Print / Paper B&W' },
                  ]}
                />
              }
            />
            <SettingRow
              id="set-erd-png-scale"
              label="PNG export resolution"
              description="Scale multiplier for rasterized PNG downloads."
              control={
                <SimpleSelect
                  id="set-erd-png-scale"
                  value={String(settings.erdPngScale)}
                  onValueChange={v => update({ erdPngScale: Number(v) === 3 ? 3 : 2 })}
                  options={[
                    { value: '2', label: '2× (Standard HiDPI)' },
                    { value: '3', label: '3× (Publication Print)' },
                  ]}
                />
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
                <NumberField id="set-max-lhs" min={1} max={6} value={settings.maxLhsSize} onValueChange={v => update({ maxLhsSize: v })} />
              }
            />
            <SettingRow
              id="set-fd-sample"
              label="FD sampling row count (0 = exact full scan)"
              description="Rows sampled to propose candidate FDs before full-table verification. Set to 0 for complete exact mining."
              control={
                <NumberField id="set-fd-sample" min={0} max={500000} step={1000} value={settings.fdSampleSize} onValueChange={v => update({ fdSampleSize: v })} />
              }
            />
            <SettingRow
              id="set-near-key"
              label="Near-key pruning ratio (1.00 = off)"
              description="Skip non-unique determinants above this distinct-value ratio on tables of 200+ rows. Set 1.00 for exhaustive research runs."
              control={
                <NumberField id="set-near-key" min={0.5} max={1} step={0.05} value={settings.nearKeyRatio} onValueChange={v => update({ nearKeyRatio: v })} />
              }
            />
            <SettingRow
              id="set-null-sem"
              label="NULL comparison semantics"
              description="Choose whether two NULLs count as equal (classic TANE) or distinct values (SQL semantics)."
              control={
                <SimpleSelect
                  id="set-null-sem"
                  value={settings.fdNullSemantics}
                  onValueChange={v => update({ fdNullSemantics: v as 'equal' | 'distinct' })}
                  options={[
                    { value: 'equal', label: 'Equal (NULL = NULL)' },
                    { value: 'distinct', label: 'Distinct (SQL NULL ≠ NULL)' },
                  ]}
                />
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
                <NumberField id="set-min-conf" min={0.5} max={1} step={0.05} value={settings.minFdConfidence} onValueChange={v => update({ minFdConfidence: v })} />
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
                  <NumberField id="set-max-combos" min={10000} max={10000000} step={50000} value={settings.maxFdCombinations} onValueChange={v => update({ maxFdCombinations: v })} />
                }
              />
            ) : (
              <SettingRow
                id="set-fd-timeout"
                label="FD mining time budget (ms, 0 = unlimited)"
                description="Wall-clock budget per table before FD lattice exploration stops cleanly."
                control={
                  <NumberField id="set-fd-timeout" min={0} max={600000} step={5000} value={settings.timeoutMs} onValueChange={v => update({ timeoutMs: v })} />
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
                <SimpleSelect
                  id="set-naming-mode"
                  value={settings.namingMode}
                  onValueChange={v => update({ namingMode: v as 'model' | 'rules' })}
                  options={[
                    { value: 'model', label: 'On-device AI model' },
                    { value: 'rules', label: 'Instant key rules' },
                  ]}
                />
              }
            />
            <SettingRow
              id="set-mvd-cols"
              label="4NF MVD search max columns"
              description="Largest relation width scanned for multivalued dependencies (default 24, up from 16)."
              control={
                <NumberField id="set-mvd-cols" min={6} max={36} value={settings.mvdMaxAttributes} onValueChange={v => update({ mvdMaxAttributes: v })} />
              }
            />
            <SettingRow
              id="set-mvd-timeout"
              label="4NF MVD time budget (ms)"
              description="Per-relation time budget for exact MVD discovery."
              control={
                <NumberField id="set-mvd-timeout" min={1000} max={120000} step={1000} value={settings.mvdTimeoutMs} onValueChange={v => update({ mvdTimeoutMs: v })} />
              }
            />
            <SettingRow
              id="set-lossless-rows"
              label="Lossless instance verification row limit"
              description="Maximum table rows checked directly on data (streaming absorption checks up to 2M+ rows in O(N))."
              control={
                <NumberField id="set-lossless-rows" min={10000} max={10000000} step={100000} value={settings.losslessVerifyMaxRows} onValueChange={v => update({ losslessVerifyMaxRows: v })} />
              }
            />
            <SettingRow
              id="set-fk-cont"
              label="Cross-table FK minimum containment"
              description="Fraction of non-null child values that must exist in the parent key (default 0.95)."
              control={
                <NumberField id="set-fk-cont" min={0.5} max={1} step={0.05} value={settings.fkMinContainment} onValueChange={v => update({ fkMinContainment: v })} />
              }
            />
            <SettingRow
              id="set-fk-score"
              label="Cross-table FK minimum confidence score"
              description="Combined containment, name, coverage, and type threshold for accepting a foreign key (default 0.70)."
              control={
                <NumberField id="set-fk-score" min={0.4} max={0.95} step={0.05} value={settings.fkMinScore} onValueChange={v => update({ fkMinScore: v })} />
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
                <SimpleSelect
                  id="set-sql-dialect"
                  value={settings.sqlDialect}
                  onValueChange={v => update({ sqlDialect: v as SQLDialect })}
                  options={[
                    { value: 'sqlite', label: 'SQLite' },
                    { value: 'postgresql', label: 'PostgreSQL' },
                    { value: 'mysql', label: 'MySQL' },
                    { value: 'ansi', label: 'Standard SQL (ANSI)' },
                  ]}
                />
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
                <NumberField id="set-max-files" min={0} max={32} value={settings.maxParallelFiles} onValueChange={v => update({ maxParallelFiles: v })} />
              }
            />
            <SettingRow
              id="set-mem-budget"
              label="Memory budget in MB (0 = auto)"
              description="Target RAM ceiling used by the parallel file scheduler before queuing additional files."
              control={
                <NumberField id="set-mem-budget" min={0} max={131072} step={512} value={settings.memoryBudgetMb} onValueChange={v => update({ memoryBudgetMb: v })} />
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
      style={{ ['--nf-palette-width' as string]: '224px' }}
    >
      {/* Same header as the Results page: logo and Back on the left, the page title, and the page's icon actions. */}
      <header className="nf-header">
        <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/icon.png" alt="DBE₂" className="h-7 w-7 shrink-0 object-contain" />
            <Button variant="ghost" onClick={onBack} aria-label="Back to the previous page" className="shrink-0">
              <ArrowLeft />
              <span className="hidden sm:inline">Back</span>
            </Button>
          </div>
          <h1 className="min-w-0 truncate text-sm font-medium text-gray-900">Settings</h1>
          <div className="flex items-center justify-end gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Import settings JSON"
              onChange={e => void handleImport(e.target.files?.[0])}
            />
            <IconButton label="Import settings from a JSON file" icon={<Upload />} onClick={() => fileInputRef.current?.click()} />
            <IconButton label="Export settings to a JSON file" icon={<Download />} onClick={handleExport} />
            <IconButton label="Reset all settings to defaults" icon={<RotateCcw />} onClick={handleReset} />
          </div>
        </div>
      </header>

      {/* Left category sidebar + right scrollable panels (direct grid children of .nf-shell) */}
      <aside className="nf-palette" aria-label="Settings categories">
        <nav className="flex h-full min-h-0 flex-col overflow-hidden rounded-[inherit]" aria-label="Settings sections">
          <div className="flex shrink-0 items-baseline gap-2 border-b border-gray-200 px-3 py-2.5">
            <h2 className="text-sm font-semibold text-gray-900">Sections</h2>
            <span className="text-xs tabular-nums text-gray-500">{CATEGORIES.length}</span>
          </div>
          <div className="relative shrink-0 px-2 pt-2">
            <Search className="pointer-events-none absolute left-4.5 top-1/2 mt-1 size-3.5 -translate-y-1/2 text-gray-500" aria-hidden />
            <Input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search settings…"
              aria-label="Search settings"
              className="pl-8"
            />
          </div>
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2 pb-2 pt-2">
            {CATEGORIES.map(cat => {
              const Icon = cat.icon;
              const selected = !search.trim() && activeCategory === cat.id;
              const matched = !search.trim() || matchingCategories.includes(cat);
              return (
                <li key={cat.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setActiveCategory(cat.id);
                    }}
                    aria-current={selected ? 'page' : undefined}
                    title={cat.description}
                    className={[
                      'group relative flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400',
                      selected ? '' : 'hover:bg-gray-100',
                      matched ? '' : 'opacity-40',
                    ].join(' ')}
                  >
                    {selected && (
                      <motion.span
                        layoutId="nf-settings-active"
                        className="absolute inset-0 rounded-lg bg-gray-100"
                        transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                        aria-hidden
                      />
                    )}
                    <span
                      className={`relative flex size-5 shrink-0 items-center justify-center [&_svg]:size-4 ${selected ? 'text-gray-900' : 'text-gray-500'}`}
                      aria-hidden
                    >
                      <Icon />
                    </span>
                    <span className={`relative min-w-0 flex-1 truncate text-sm ${selected ? 'font-medium text-gray-900' : 'text-gray-700'}`}>
                      {cat.label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </aside>

      <main className="nf-canvas-panel">
        <motion.div
          key={search.trim() ? 'search' : activeCategory}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="min-h-0 flex-1 overflow-y-auto p-6"
          role="region"
          aria-label="Settings options"
          tabIndex={0}
        >
          <div className="mx-auto max-w-3xl space-y-6">
            {/* Quick Role Presets */}
            <section aria-label="Role presets" className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-gray-200 bg-gray-50 px-5 py-3">
                <Sparkles className="size-4 text-teal-600" aria-hidden />
                <h2 className="text-sm font-semibold text-gray-900">Quick profiles</h2>
                <span className="text-xs text-gray-600">One-click configurations tailored to your workflow</span>
              </div>
              <div className="p-5">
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
              </div>
            </section>

            {/* Category Cards */}
            {shownCategories.length === 0 ? (
              <div className="rounded-lg border border-gray-200 bg-white p-8 text-center text-sm text-gray-600 shadow-sm">
                No settings match “{search}”.
              </div>
            ) : (
              shownCategories.map(cat => {
                const Icon = cat.icon;
                return (
                  <section
                    key={cat.id}
                    aria-labelledby={`heading-${cat.id}`}
                    className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm"
                  >
                    <div className="flex items-start gap-2 border-b border-gray-200 bg-gray-50 px-5 py-3">
                      <Icon className="mt-0.5 size-4 shrink-0 text-teal-600" aria-hidden />
                      <div>
                        <h2 id={`heading-${cat.id}`} className="text-sm font-semibold text-gray-900">
                          {cat.label}
                        </h2>
                        <p className="mt-0.5 text-xs text-gray-600">{cat.description}</p>
                      </div>
                    </div>
                    <div className="px-5 py-1">{renderCategory(cat)}</div>
                  </section>
                );
              })
            )}
          </div>
        </motion.div>
      </main>
    </div>
  );
}
