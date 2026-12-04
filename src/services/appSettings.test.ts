// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetSettingsCacheForTests,
  applySettingsPreset,
  DEFAULT_APP_SETTINGS,
  exportSettingsJson,
  loadAppSettings,
  parseSettingsJson,
  resetAppSettings,
  sanitizeAppSettings,
  saveAppSettings,
  settingsToProcessingOptions,
} from './appSettings';

beforeEach(() => {
  localStorage.clear();
  _resetSettingsCacheForTests();
});

describe('appSettings store & Rust option mapping', () => {
  it('loads defaults and persists partial updates to localStorage', () => {
    const initial = loadAppSettings();
    expect(initial.erdNotation).toBe(DEFAULT_APP_SETTINGS.erdNotation);
    expect(initial.skipPreambleRows).toBe(true);
    expect(initial.mvdMaxAttributes).toBe(24);
    expect(initial.losslessVerifyMaxRows).toBe(2_000_000);

    saveAppSettings({ erdNotation: 'uml', sqlDialect: 'postgresql', maxLhsSize: 5 });
    _resetSettingsCacheForTests();

    const reloaded = loadAppSettings();
    expect(reloaded.erdNotation).toBe('uml');
    expect(reloaded.sqlDialect).toBe('postgresql');
    expect(reloaded.maxLhsSize).toBe(5);
  });

  it('clamps invalid and out-of-bounds values safely', () => {
    const clean = sanitizeAppSettings({
      maxLhsSize: 99,
      nearKeyRatio: 0.1,
      mvdMaxAttributes: 2,
      erdPngScale: 9 as unknown as 2,
      sqlDialect: 'oracle' as unknown as 'sqlite',
    });
    expect(clean.maxLhsSize).toBe(6);
    expect(clean.nearKeyRatio).toBe(0.5);
    expect(clean.mvdMaxAttributes).toBe(6);
    expect(clean.erdPngScale).toBe(2);
    expect(clean.sqlDialect).toBe('sqlite');
  });

  it('applies Researcher, Engineer, Student, and Low Memory presets cleanly', () => {
    const researcher = applySettingsPreset('researcher');
    expect(researcher.fdSampleSize).toBe(0);
    expect(researcher.nearKeyRatio).toBe(1.0);
    expect(researcher.deterministicFdBudget).toBe(true);
    expect(researcher.erdExportTheme).toBe('print');

    const opts = settingsToProcessingOptions(researcher);
    expect(opts.fdSampleSize).toBe(0);
    expect(opts.timeout).toBe(0);
    expect(opts.maxFdCombinations).toBe(500_000);
    expect(opts.fdNullSemantics).toBe('distinct');

    const student = applySettingsPreset('student');
    expect(student.teachingMode).toBe(true);
    expect(student.erdNotation).toBe('chen');
    expect(student.namingMode).toBe('rules');

    // Switching presets must not leak prior preset flags
    const engineer = applySettingsPreset('engineer');
    expect(engineer.teachingMode).toBe(false);
    expect(engineer.sqlDialect).toBe('postgresql');
    expect(engineer.sqlIncludeFkIndexes).toBe(true);

    const lowMem = applySettingsPreset('lowMemory');
    expect(lowMem.lowMemoryMode).toBe(true);
    expect(lowMem.maxParallelFiles).toBe(1);
    expect(settingsToProcessingOptions(lowMem).memoryBudgetMb).toBe(2048);

    // Compact density applies data-density attribute on <html>
    saveAppSettings({ compactDensity: true });
    expect(document.documentElement.dataset.density).toBe('compact');
    saveAppSettings({ compactDensity: false });
    expect(document.documentElement.dataset.density).toBe('comfortable');
  });

  it('round-trips JSON export/import and resets cleanly', () => {
    const custom = saveAppSettings({
      erdDirection: 'LR',
      sqlIncludeFkIndexes: true,
      sqlIncludeDropTable: true,
      skipPreambleRows: false,
    });
    const json = exportSettingsJson(custom);
    const parsed = parseSettingsJson(json);
    expect(parsed.erdDirection).toBe('LR');
    expect(parsed.sqlIncludeFkIndexes).toBe(true);
    expect(parsed.skipPreambleRows).toBe(false);

    const reset = resetAppSettings();
    expect(reset.erdDirection).toBe('TB');
    expect(reset.sqlIncludeFkIndexes).toBe(false);
    expect(reset.skipPreambleRows).toBe(true);
  });
});
