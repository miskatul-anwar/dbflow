// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetSettingsCacheForTests,
  applySettingsPreset,
  DEFAULT_APP_SETTINGS,
  exportSettingsJson,
  loadAppSettings,
  activeSettingsPreset,
  initAppSettings,
  parseSettingsJson,
  resetAppSettings,
  saveAppSettings,
  settingsToProcessingOptions,
} from './appSettings';

beforeEach(async () => {
  localStorage.clear();
  _resetSettingsCacheForTests();
  await initAppSettings();
});

describe('appSettings store & Rust option mapping', () => {
  it('loads defaults and persists partial updates to localStorage', async () => {
    const initial = loadAppSettings();
    expect(initial.erdNotation).toBe(DEFAULT_APP_SETTINGS.erdNotation);
    expect(initial.skipPreambleRows).toBe(true);
    expect(initial.mvdMaxAttributes).toBe(24);
    expect(initial.losslessVerifyMaxRows).toBe(2_000_000);

    await saveAppSettings({ erdNotation: 'uml', sqlDialect: 'postgresql', maxLhsSize: 5 });
    _resetSettingsCacheForTests();

    const reloaded = loadAppSettings();
    expect(reloaded.erdNotation).toBe('uml');
    expect(reloaded.sqlDialect).toBe('postgresql');
    expect(reloaded.maxLhsSize).toBe(5);
  });

  it('clamps invalid and out-of-bounds values safely', async () => {
    const clean = await saveAppSettings({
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

  it('applies Researcher, Engineer, Student, and Low Memory presets cleanly', async () => {
    const researcher = await applySettingsPreset('researcher');
    expect(researcher.fdSampleSize).toBe(0);
    expect(researcher.nearKeyRatio).toBe(1.0);
    expect(researcher.deterministicFdBudget).toBe(true);
    expect(researcher.erdExportTheme).toBe('print');

    const opts = await settingsToProcessingOptions(researcher);
    expect(opts.fdSampleSize).toBe(0);
    expect(opts.timeout).toBe(0);
    expect(opts.maxFdCombinations).toBe(500_000);
    expect(opts.fdNullSemantics).toBe('distinct');

    const student = await applySettingsPreset('student');
    expect(student.teachingMode).toBe(true);
    expect(student.erdNotation).toBe('chen');
    expect(student.namingMode).toBe('rules');

    // Switching presets must not leak prior preset flags
    const engineer = await applySettingsPreset('engineer');
    expect(engineer.teachingMode).toBe(false);
    expect(engineer.sqlDialect).toBe('postgresql');
    expect(engineer.sqlIncludeFkIndexes).toBe(true);

    const lowMem = await applySettingsPreset('lowMemory');
    expect(lowMem.lowMemoryMode).toBe(true);
    expect(lowMem.maxParallelFiles).toBe(1);
    expect((await settingsToProcessingOptions(lowMem)).memoryBudgetMb).toBe(2048);

    // Compact density applies data-density attribute on <html>
    await saveAppSettings({ compactDensity: true });
    expect(document.documentElement.dataset.density).toBe('compact');
    await saveAppSettings({ compactDensity: false });
    expect(document.documentElement.dataset.density).toBe('comfortable');
  });

  it('round-trips JSON export/import and resets cleanly', async () => {
    const custom = await saveAppSettings({
      erdDirection: 'LR',
      sqlIncludeFkIndexes: true,
      sqlIncludeDropTable: true,
      skipPreambleRows: false,
    });
    const json = exportSettingsJson(custom);
    const parsed = await parseSettingsJson(json);
    expect(parsed.erdDirection).toBe('LR');
    expect(parsed.sqlIncludeFkIndexes).toBe(true);
    expect(parsed.skipPreambleRows).toBe(false);

    const reset = await resetAppSettings();
    expect(reset.erdDirection).toBe('TB');
    expect(reset.sqlIncludeFkIndexes).toBe(false);
    expect(reset.skipPreambleRows).toBe(true);
  });

  it('follows the naming switch, which is off by default on phones', async () => {
    await saveAppSettings({ namingMode: 'model' });
    localStorage.setItem('dbe2.modelNaming', 'off');
    _resetSettingsCacheForTests();
    expect(loadAppSettings().namingMode).toBe('rules');
    expect((await settingsToProcessingOptions(loadAppSettings())).namingMode).toBe('rules');
  });

  it('presets keep the appearance choices and are recognised afterwards', async () => {
    await saveAppSettings({ compactDensity: true, showMinimap: false, confirmCloseWorkspace: false });
    expect(activeSettingsPreset()).toBe('balanced');

    const researcher = await applySettingsPreset('researcher');
    expect(researcher.compactDensity).toBe(true);
    expect(researcher.showMinimap).toBe(false);
    expect(researcher.confirmCloseWorkspace).toBe(false);
    expect(activeSettingsPreset()).toBe('researcher');

    // Changing an analysis setting by hand leaves the preset.
    expect((await saveAppSettings({ maxLhsSize: 2 }), activeSettingsPreset())).toBeNull();
    expect((await applySettingsPreset('balanced'), activeSettingsPreset())).toBe('balanced');
  });

  it('imports a partial settings file without resetting the rest', async () => {
    const current = await saveAppSettings({ sqlDialect: 'mysql', erdDirection: 'LR' });
    const imported = await parseSettingsJson(JSON.stringify({ settings: { erdNotation: 'uml' } }), current);
    expect(imported.erdNotation).toBe('uml');
    expect(imported.sqlDialect).toBe('mysql');
    expect(imported.erdDirection).toBe('LR');
  });

  it('All renders every SQL dialect; one dialect renders only that one', async () => {
    expect(await settingsToProcessingOptions(await saveAppSettings({ sqlDialect: 'mysql' }))).toMatchObject({ sqlDialect: 'mysql', sqlAllDialects: false });
    const all = await saveAppSettings({ sqlDialect: 'all', erdNotation: 'all' });
    expect(all.erdNotation).toBe('all');
    expect(await settingsToProcessingOptions(all)).toMatchObject({ sqlDialect: 'postgresql', sqlAllDialects: true });
  });
});
