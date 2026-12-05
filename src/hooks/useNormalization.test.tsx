// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('../services/api/engineClient', () => ({
  runEngine: (_files: File[], _ops: string[], _progress: unknown, options: Record<string, unknown>) => {
    sent.push(options);
    return { promise: Promise.resolve({ success: true, outputFiles: [], logs: [], stats: {} }), cancel: () => {} };
  },
}));
import { useNormalization } from './useNormalization';
import { _resetSettingsCacheForTests, saveAppSettings } from '../services/appSettings';

beforeEach(() => {
  localStorage.clear();
  _resetSettingsCacheForTests();
  sent.length = 0;
});

describe('run options', () => {
  it('keeps the Settings SQL dialect when the canvas names none', async () => {
    await saveAppSettings({ sqlDialect: 'mysql' });
    const { result } = renderHook(() => useNormalization());
    await act(() => result.current.processFiles([], ['Data Loader'], { sqlDialect: undefined }));
    expect(sent[0].sqlDialect).toBe('mysql');
  });

  it('a dialect named on the canvas wins over Settings', async () => {
    await saveAppSettings({ sqlDialect: 'mysql' });
    const { result } = renderHook(() => useNormalization());
    await act(() => result.current.processFiles([], ['Data Loader'], { sqlDialect: 'postgresql' }));
    expect(sent[0].sqlDialect).toBe('postgresql');
  });
});
