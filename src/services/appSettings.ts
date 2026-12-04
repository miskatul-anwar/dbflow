/**
 * Workspace-agnostic application settings for DBE2.
 * Persists to `localStorage` and Tauri's disk-backed `settings.json`, stays synchronized with
 * `dbe2.theme` and `dbe2.modelNaming`, and maps directly to Rust `ProcessingOptions`.
 */
import type { ProcessingOptions, SQLDialect } from './api/databaseService';
import type { ErdDirection, ErdNotation } from './erd/erdModel';
import { getStoredSetting, setStoredSetting } from './settingsStore';
import { modelNamingDefault, modelNamingEnabled, setModelNaming } from './naming/userNames';
import { setThemePreference, themePreference, type ThemePreference } from '../theme/theme';

/** A notation, or every notation with a switcher on the ER diagram page. */
export type ErdNotationSetting = ErdNotation | 'all';
/** A dialect, or every dialect rendered and a switcher on the SQL page. */
export type SqlDialectSetting = SQLDialect | 'all';

export type SettingsPresetId = 'balanced' | 'researcher' | 'engineer' | 'student' | 'lowMemory';

export interface AppSettings {
  // Appearance
  theme: ThemePreference;
  compactDensity: boolean;
  showMinimap: boolean;
  confirmCloseWorkspace: boolean;

  // ER Diagrams & Exports
  erdNotation: ErdNotationSetting;
  erdDirection: ErdDirection;
  erdShowAttributes: 'auto' | 'always' | 'never';
  erdExportTheme: 'match' | 'light' | 'dark' | 'print';
  erdPngScale: 2 | 3;

  // Data Ingestion & CSV
  skipPreambleRows: boolean;
  mergeOverlappingFiles: boolean;

  // Dependency Mining & Analysis
  maxLhsSize: number;
  fdSampleSize: number;
  nearKeyRatio: number;
  fdNullSemantics: 'equal' | 'distinct';
  completeDeterminantsOnly: boolean;
  acceptApproximateFDs: boolean;
  minFdConfidence: number;
  minRowsForNonKeyDeterminants: number;
  deterministicFdBudget: boolean;
  maxFdCombinations: number;
  timeoutMs: number;
  flagSpuriousFds: boolean;

  // Normalization, Verification & Naming
  namingMode: 'model' | 'rules';
  mvdMaxAttributes: number;
  mvdTimeoutMs: number;
  losslessVerifyMaxRows: number;
  fkMinContainment: number;
  fkMinScore: number;

  // SQL & Code Generation
  sqlDialect: SqlDialectSetting;
  sqlIncludeDropTable: boolean;
  sqlIncludeFkIndexes: boolean;
  sqlIncludeComments: boolean;

  // Performance & Memory
  lowMemoryMode: boolean;
  enableParallelProcessing: boolean;
  maxParallelFiles: number;
  memoryBudgetMb: number;
  keepIntermediateRows: boolean;

  // Learning & Teaching Mode
  teachingMode: boolean;
  showTheoryExplanations: boolean;
}

const STORAGE_KEY = 'dbe2.settings.v1';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  compactDensity: false,
  showMinimap: true,
  confirmCloseWorkspace: true,

  erdNotation: 'crow',
  erdDirection: 'TB',
  erdShowAttributes: 'auto',
  erdExportTheme: 'match',
  erdPngScale: 2,

  skipPreambleRows: true,
  mergeOverlappingFiles: false,

  maxLhsSize: 4,
  fdSampleSize: 10_000,
  nearKeyRatio: 0.9,
  fdNullSemantics: 'equal',
  completeDeterminantsOnly: true,
  acceptApproximateFDs: false,
  minFdConfidence: 0.85,
  minRowsForNonKeyDeterminants: 10,
  deterministicFdBudget: false,
  maxFdCombinations: 250_000,
  timeoutMs: 30_000,
  flagSpuriousFds: true,

  namingMode: 'model',
  mvdMaxAttributes: 24,
  mvdTimeoutMs: 15_000,
  losslessVerifyMaxRows: 2_000_000,
  fkMinContainment: 0.95,
  fkMinScore: 0.7,

  sqlDialect: 'sqlite',
  sqlIncludeDropTable: false,
  sqlIncludeFkIndexes: false,
  sqlIncludeComments: true,

  lowMemoryMode: false,
  enableParallelProcessing: true,
  maxParallelFiles: 0,
  memoryBudgetMb: 0,
  keepIntermediateRows: false,

  teachingMode: false,
  showTheoryExplanations: true,
};

export interface SettingsPreset {
  id: SettingsPresetId;
  label: string;
  audience: string;
  description: string;
  patch: Partial<AppSettings>;
}

export const SETTINGS_PRESETS: SettingsPreset[] = [
  {
    id: 'balanced',
    label: 'Balanced',
    audience: 'Default',
    description: 'Fast parallel analysis, smart near-key pruning, and interactive Crow’s foot ERDs.',
    patch: {},
  },
  {
    id: 'researcher',
    label: 'Researcher',
    audience: 'Exact & Reproducible',
    description: 'Full-data FD scan, deterministic budget, no near-key pruning, 24-col 4NF, and print-ready B&W SVG exports.',
    patch: {
      fdSampleSize: 0,
      nearKeyRatio: 1.0,
      fdNullSemantics: 'distinct',
      deterministicFdBudget: true,
      maxFdCombinations: 500_000,
      timeoutMs: 0,
      flagSpuriousFds: true,
      mvdMaxAttributes: 24,
      losslessVerifyMaxRows: 2_000_000,
      erdExportTheme: 'print',
      erdPngScale: 3,
      showTheoryExplanations: true,
    },
  },
  {
    id: 'engineer',
    label: 'Engineer',
    audience: 'Production DDL',
    description: 'PostgreSQL DDL with FK indexes and comments, Crow’s foot diagrams, and parallel multi-file processing.',
    patch: {
      sqlDialect: 'postgresql',
      sqlIncludeFkIndexes: true,
      sqlIncludeComments: true,
      erdNotation: 'crow',
      erdShowAttributes: 'always',
      enableParallelProcessing: true,
      lowMemoryMode: false,
      fkMinContainment: 0.95,
      fkMinScore: 0.7,
    },
  },
  {
    id: 'student',
    label: 'Student',
    audience: 'Guided Learning',
    description: 'Teaching hints, theory explanations, Chen textbook notation, spurious-FD warnings, and instant rule-based naming.',
    patch: {
      teachingMode: true,
      showTheoryExplanations: true,
      flagSpuriousFds: true,
      erdNotation: 'chen',
      erdShowAttributes: 'always',
      namingMode: 'rules',
      sqlIncludeComments: true,
    },
  },
  {
    id: 'lowMemory',
    label: 'Low Memory',
    audience: 'Laptops & Huge CSVs',
    description: 'Serializes multi-file analysis, caps memory budget, releases intermediate rows early, and disables local LLM naming.',
    patch: {
      lowMemoryMode: true,
      maxParallelFiles: 1,
      memoryBudgetMb: 2048,
      keepIntermediateRows: false,
      namingMode: 'rules',
      fdSampleSize: 5_000,
    },
  },
];

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function sanitizeAppSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const s = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_APP_SETTINGS;
  return {
    theme: oneOf(s.theme, ['system', 'light', 'dark'] as const, themePreference()),
    compactDensity: typeof s.compactDensity === 'boolean' ? s.compactDensity : d.compactDensity,
    showMinimap: typeof s.showMinimap === 'boolean' ? s.showMinimap : d.showMinimap,
    confirmCloseWorkspace:
      typeof s.confirmCloseWorkspace === 'boolean' ? s.confirmCloseWorkspace : d.confirmCloseWorkspace,

    erdNotation: oneOf(s.erdNotation, ['crow', 'chen', 'barker', 'uml', 'all'] as const, d.erdNotation),
    erdDirection: oneOf(s.erdDirection, ['TB', 'LR'] as const, d.erdDirection),
    erdShowAttributes: oneOf(s.erdShowAttributes, ['auto', 'always', 'never'] as const, d.erdShowAttributes),
    erdExportTheme: oneOf(s.erdExportTheme, ['match', 'light', 'dark', 'print'] as const, d.erdExportTheme),
    erdPngScale: s.erdPngScale === 3 ? 3 : 2,

    skipPreambleRows: typeof s.skipPreambleRows === 'boolean' ? s.skipPreambleRows : d.skipPreambleRows,
    mergeOverlappingFiles:
      typeof s.mergeOverlappingFiles === 'boolean' ? s.mergeOverlappingFiles : d.mergeOverlappingFiles,

    maxLhsSize: Math.round(clampNum(s.maxLhsSize, d.maxLhsSize, 1, 6)),
    fdSampleSize: Math.round(clampNum(s.fdSampleSize, d.fdSampleSize, 0, 500_000)),
    nearKeyRatio: Number(clampNum(s.nearKeyRatio, d.nearKeyRatio, 0.5, 1.0).toFixed(2)),
    fdNullSemantics: oneOf(s.fdNullSemantics, ['equal', 'distinct'] as const, d.fdNullSemantics),
    completeDeterminantsOnly:
      typeof s.completeDeterminantsOnly === 'boolean' ? s.completeDeterminantsOnly : d.completeDeterminantsOnly,
    acceptApproximateFDs:
      typeof s.acceptApproximateFDs === 'boolean' ? s.acceptApproximateFDs : d.acceptApproximateFDs,
    minFdConfidence: Number(clampNum(s.minFdConfidence, d.minFdConfidence, 0.5, 1.0).toFixed(2)),
    minRowsForNonKeyDeterminants: Math.round(
      clampNum(s.minRowsForNonKeyDeterminants, d.minRowsForNonKeyDeterminants, 0, 1000),
    ),
    deterministicFdBudget:
      typeof s.deterministicFdBudget === 'boolean' ? s.deterministicFdBudget : d.deterministicFdBudget,
    maxFdCombinations: Math.round(clampNum(s.maxFdCombinations, d.maxFdCombinations, 10_000, 10_000_000)),
    timeoutMs: Math.round(clampNum(s.timeoutMs, d.timeoutMs, 0, 600_000)),
    flagSpuriousFds: typeof s.flagSpuriousFds === 'boolean' ? s.flagSpuriousFds : d.flagSpuriousFds,

    namingMode: oneOf(s.namingMode, ['model', 'rules'] as const, modelNamingEnabled() ? 'model' : 'rules'),
    mvdMaxAttributes: Math.round(clampNum(s.mvdMaxAttributes, d.mvdMaxAttributes, 6, 36)),
    mvdTimeoutMs: Math.round(clampNum(s.mvdTimeoutMs, d.mvdTimeoutMs, 1_000, 120_000)),
    losslessVerifyMaxRows: Math.round(clampNum(s.losslessVerifyMaxRows, d.losslessVerifyMaxRows, 10_000, 10_000_000)),
    fkMinContainment: Number(clampNum(s.fkMinContainment, d.fkMinContainment, 0.5, 1.0).toFixed(2)),
    fkMinScore: Number(clampNum(s.fkMinScore, d.fkMinScore, 0.4, 0.95).toFixed(2)),

    sqlDialect: oneOf(s.sqlDialect, ['sqlite', 'postgresql', 'mysql', 'ansi', 'all'] as const, d.sqlDialect),
    sqlIncludeDropTable:
      typeof s.sqlIncludeDropTable === 'boolean' ? s.sqlIncludeDropTable : d.sqlIncludeDropTable,
    sqlIncludeFkIndexes:
      typeof s.sqlIncludeFkIndexes === 'boolean' ? s.sqlIncludeFkIndexes : d.sqlIncludeFkIndexes,
    sqlIncludeComments: typeof s.sqlIncludeComments === 'boolean' ? s.sqlIncludeComments : d.sqlIncludeComments,

    lowMemoryMode: typeof s.lowMemoryMode === 'boolean' ? s.lowMemoryMode : d.lowMemoryMode,
    enableParallelProcessing:
      typeof s.enableParallelProcessing === 'boolean' ? s.enableParallelProcessing : d.enableParallelProcessing,
    maxParallelFiles: Math.round(clampNum(s.maxParallelFiles, d.maxParallelFiles, 0, 32)),
    memoryBudgetMb: Math.round(clampNum(s.memoryBudgetMb, d.memoryBudgetMb, 0, 131_072)),
    keepIntermediateRows:
      typeof s.keepIntermediateRows === 'boolean' ? s.keepIntermediateRows : d.keepIntermediateRows,

    teachingMode: typeof s.teachingMode === 'boolean' ? s.teachingMode : d.teachingMode,
    showTheoryExplanations:
      typeof s.showTheoryExplanations === 'boolean' ? s.showTheoryExplanations : d.showTheoryExplanations,
  };
}

let cachedSettings: AppSettings | null = null;
const listeners = new Set<() => void>();

export function applyDensity(compact: boolean): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.density = compact ? 'compact' : 'comfortable';
  }
}

/**
 * The applied theme (`dbe2.theme`) and the naming switch (`dbe2.modelNaming`, off by default on phones) are the
 * source of truth; the copies kept in these settings can lag behind them.
 */
function withLiveSwitches(s: AppSettings): AppSettings {
  return { ...s, theme: themePreference(), namingMode: modelNamingEnabled() ? 'model' : 'rules' };
}

/** Settings the role presets leave alone: how the app looks and behaves, not how it analyses. */
const PRESET_KEEPS = ['theme', 'compactDensity', 'showMinimap', 'confirmCloseWorkspace'] as const;

/** The full settings a preset gives, over `current` (whose appearance choices it keeps). */
export function presetSettings(id: SettingsPresetId, current: AppSettings): AppSettings {
  const preset = SETTINGS_PRESETS.find(p => p.id === id);
  const kept = Object.fromEntries(PRESET_KEEPS.map(k => [k, current[k]])) as Partial<AppSettings>;
  // Merge over clean defaults so flags from an earlier preset never leak into this one.
  return sanitizeAppSettings({
    ...DEFAULT_APP_SETTINGS,
    namingMode: modelNamingDefault() ? 'model' : 'rules',
    ...preset?.patch,
    ...kept,
  });
}

/** The preset the settings match exactly, if any. */
export function matchingPreset(settings: AppSettings): SettingsPresetId | null {
  for (const p of SETTINGS_PRESETS) {
    const want = presetSettings(p.id, settings);
    if ((Object.keys(want) as (keyof AppSettings)[]).every(k => want[k] === settings[k])) return p.id;
  }
  return null;
}

function notify() {
  listeners.forEach(fn => fn());
}

export function loadAppSettings(): AppSettings {
  if (cachedSettings) return cachedSettings;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const stored = raw ? (JSON.parse(raw) as Partial<AppSettings>) : undefined;
    cachedSettings = withLiveSwitches(sanitizeAppSettings(stored));
  } catch {
    cachedSettings = sanitizeAppSettings(undefined);
  }
  applyDensity(cachedSettings.compactDensity);
  return cachedSettings;
}

export function saveAppSettings(patch: Partial<AppSettings>): AppSettings {
  const prev = loadAppSettings();
  const next = sanitizeAppSettings({ ...prev, ...patch });
  cachedSettings = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage errors */
  }
  setStoredSetting(STORAGE_KEY, next);
  applyDensity(next.compactDensity);
  if (patch.theme !== undefined && themePreference() !== next.theme) setThemePreference(next.theme);
  if (patch.namingMode !== undefined && modelNamingEnabled() !== (next.namingMode === 'model')) {
    setModelNaming(next.namingMode === 'model');
  }
  notify();
  return next;
}

export function applySettingsPreset(id: SettingsPresetId): AppSettings {
  if (!SETTINGS_PRESETS.some(p => p.id === id)) return loadAppSettings();
  return saveAppSettings(presetSettings(id, loadAppSettings()));
}

export function resetAppSettings(): AppSettings {
  const naming = modelNamingDefault();
  const next = sanitizeAppSettings({ ...DEFAULT_APP_SETTINGS, theme: 'system', namingMode: naming ? 'model' : 'rules' });
  cachedSettings = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  setStoredSetting(STORAGE_KEY, next);
  applyDensity(next.compactDensity);
  setThemePreference('system');
  setModelNaming(naming);
  notify();
  return next;
}

export async function hydrateAppSettings(): Promise<AppSettings> {
  const stored = await getStoredSetting<Partial<AppSettings>>(STORAGE_KEY);
  if (stored && typeof stored === 'object') {
    const merged = withLiveSwitches(sanitizeAppSettings({ ...loadAppSettings(), ...stored }));
    cachedSettings = merged;
    applyDensity(merged.compactDensity);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      /* ignore */
    }
    notify();
  }
  return loadAppSettings();
}

export function subscribeAppSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function exportSettingsJson(settings: AppSettings): string {
  return `${JSON.stringify({ app: 'dbe2', settingsVersion: 1, settings }, null, 2)}\n`;
}

/** Reads an exported settings file. Settings the file leaves out keep their value in `base`. */
export function parseSettingsJson(raw: string, base: AppSettings = DEFAULT_APP_SETTINGS): AppSettings {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid settings file');
  const obj = parsed as Record<string, unknown>;
  const inner = obj.settings && typeof obj.settings === 'object' ? obj.settings : obj;
  return sanitizeAppSettings({ ...base, ...(inner as Partial<AppSettings>) });
}

/** Map workspace-agnostic user settings onto Rust engine `ProcessingOptions`. */
export function settingsToProcessingOptions(settings: AppSettings): ProcessingOptions {
  return {
    maxLhsSize: settings.maxLhsSize,
    fdSampleSize: settings.fdSampleSize,
    nearKeyRatio: settings.nearKeyRatio,
    fdNullSemantics: settings.fdNullSemantics,
    completeDeterminantsOnly: settings.completeDeterminantsOnly,
    acceptApproximateFDs: settings.acceptApproximateFDs,
    minFdConfidence: settings.minFdConfidence,
    minRowsForNonKeyDeterminants: settings.minRowsForNonKeyDeterminants,
    timeout: settings.deterministicFdBudget ? 0 : settings.timeoutMs,
    maxFdCombinations: settings.deterministicFdBudget ? settings.maxFdCombinations : undefined,
    namingMode: settings.namingMode,
    mvdMaxAttributes: settings.mvdMaxAttributes,
    mvdTimeoutMs: settings.mvdTimeoutMs,
    losslessVerifyMaxRows: settings.losslessVerifyMaxRows,
    fkMinContainment: settings.fkMinContainment,
    fkMinScore: settings.fkMinScore,
    skipPreambleRows: settings.skipPreambleRows,
    mergeOverlappingFiles: settings.mergeOverlappingFiles,
    // "All" renders every dialect; PostgreSQL, first on the SQL page, is the one shown first.
    sqlDialect: settings.sqlDialect === 'all' ? 'postgresql' : settings.sqlDialect,
    sqlAllDialects: settings.sqlDialect === 'all',
    sqlIncludeDropTable: settings.sqlIncludeDropTable,
    sqlIncludeFkIndexes: settings.sqlIncludeFkIndexes,
    sqlIncludeComments: settings.sqlIncludeComments,
    lowMemoryMode: settings.lowMemoryMode,
    enableParallelProcessing: settings.enableParallelProcessing,
    maxParallelFiles: settings.maxParallelFiles > 0 ? settings.maxParallelFiles : undefined,
    memoryBudgetMb: settings.memoryBudgetMb > 0 ? settings.memoryBudgetMb : undefined,
    keepIntermediateRows: settings.keepIntermediateRows,
  };
}

/** Reset internal cache (used by tests). */
export function _resetSettingsCacheForTests(): void {
  cachedSettings = null;
}
