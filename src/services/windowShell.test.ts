// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setProgressBar = vi.fn(async (_state: { status: string; progress?: number }) => {});
const requestUserAttention = vi.fn(async (_type: number) => {});
const setTitle = vi.fn(async (_title: string) => {});
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setProgressBar, requestUserAttention, setTitle }),
  ProgressBarStatus: { None: 'none', Normal: 'normal', Indeterminate: 'indeterminate', Paused: 'paused', Error: 'error' },
  UserAttentionType: { Critical: 1, Informational: 2 },
}));

import {
  FAILED_MS,
  combinedProgress,
  reportRunFailed,
  reportRunProgress,
  requestAttention,
  resetWindowShell,
  setWindowTitle,
  windowTitle,
} from './windowShell';

const flush = () => new Promise(r => setTimeout(r, 0));
const lastState = () => setProgressBar.mock.calls.at(-1)?.[0];

describe('windowShell', () => {
  beforeEach(() => {
    resetWindowShell();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
    vi.useRealTimers();
    setProgressBar.mockClear();
    requestUserAttention.mockClear();
    setTitle.mockClear();
  });

  it('shows the furthest-along run when several workspaces run at once, and clears when all end', async () => {
    reportRunProgress('a', 12.4);
    await flush();
    reportRunProgress('b', 57.6);
    await flush();
    expect(lastState()).toEqual({ status: 'normal', progress: 58 });
    reportRunProgress('b', null);
    await flush();
    expect(lastState()).toEqual({ status: 'normal', progress: 12 });
    reportRunProgress('a', null);
    await flush();
    expect(lastState()).toEqual({ status: 'none' });
  });

  it('sends the taskbar a change only when the shown percent changes', async () => {
    for (const p of [40.1, 40.2, 40.3, 40.4]) {
      reportRunProgress('a', p);
      await flush();
    }
    expect(setProgressBar).toHaveBeenCalledTimes(1);
  });

  it('turns red for a moment after a failed run, then clears', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    reportRunProgress('a', 30);
    await vi.advanceTimersByTimeAsync(0);
    reportRunProgress('a', null);
    reportRunFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(lastState()).toEqual({ status: 'error', progress: 100 });
    await vi.advanceTimersByTimeAsync(FAILED_MS + 100);
    expect(lastState()).toEqual({ status: 'none' });
  });

  it('flashes the taskbar and names the workspace in the title', async () => {
    requestAttention();
    setWindowTitle('Sales 2026');
    await flush();
    expect(requestUserAttention).toHaveBeenCalledWith(2);
    expect(setTitle).toHaveBeenCalledWith('Sales 2026 — DBE₂');
  });

  it('formats the title and the combined progress', () => {
    expect(windowTitle('  Sales   2026 ')).toBe('Sales 2026 — DBE₂');
    expect(windowTitle('')).toBe('DBE₂');
    expect(windowTitle(undefined)).toBe('DBE₂');
    expect(combinedProgress([])).toBeNull();
    expect(combinedProgress([-5, 140, Number.NaN])).toBe(100);
  });

  it('does nothing in a browser or on Android', async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    reportRunProgress('a', 50);
    requestAttention();
    setWindowTitle('X');
    await flush();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 7)');
    reportRunProgress('b', 50);
    await flush();
    expect(setProgressBar).not.toHaveBeenCalled();
    expect(requestUserAttention).not.toHaveBeenCalled();
    expect(setTitle).not.toHaveBeenCalled();
  });
});
