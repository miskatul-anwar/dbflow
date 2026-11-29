/**
 * The desktop window's native extras, in one place:
 *  - run progress on the taskbar (Windows) or the dock (macOS; Linux desktops with libunity), the largest progress
 *    across workspaces, red for a moment when a run fails;
 *  - a taskbar flash / dock bounce when something finishes while the user is in another app;
 *  - the window title naming the active workspace.
 *
 * Desktop app only: in a browser and on Android every call does nothing. Never throws.
 */
import type { ProgressBarStatus, UserAttentionType, Window as TauriWindow } from '@tauri-apps/api/window';
import { isTauriMobile } from '../utils/platform';

export const APP_TITLE = 'DB2E';

/** "Sales 2026 — DB2E", or "DB2E" when the workspace has no name. */
export function windowTitle(workspace?: string | null): string {
  const name = (workspace ?? '').replace(/\s+/g, ' ').trim();
  return name ? `${name} — ${APP_TITLE}` : APP_TITLE;
}

/** The progress shown for several runs at once: the furthest along, as a whole percent, or null when none run. */
export function combinedProgress(values: Iterable<number>): number | null {
  let max: number | null = null;
  for (const v of values) {
    const pct = Math.max(0, Math.min(100, Math.round(Number.isFinite(v) ? v : 0)));
    max = max === null ? pct : Math.max(max, pct);
  }
  return max;
}

interface WindowApi {
  win: TauriWindow;
  status: typeof ProgressBarStatus;
  attention: typeof UserAttentionType;
}

const isDesktopApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && !isTauriMobile();

let api: Promise<WindowApi | null> | null = null;
function windowApi(): Promise<WindowApi | null> {
  if (!isDesktopApp()) return Promise.resolve(null);
  api ??= import('@tauri-apps/api/window')
    .then(m => ({ win: m.getCurrentWindow(), status: m.ProgressBarStatus, attention: m.UserAttentionType }))
    .catch(() => null);
  return api;
}

/** How long the taskbar stays red after a failed run. */
export const FAILED_MS = 4000;

const runs = new Map<string, number>(); // run key -> percent
let failedUntil = 0;
let lastSent = ''; // the last state sent to the window: progress arrives many times a second, the taskbar needs a change
let failTimer: ReturnType<typeof setTimeout> | null = null;

/** Forget all state (tests). */
export function resetWindowShell(): void {
  runs.clear();
  failedUntil = 0;
  lastSent = '';
  api = null;
  if (failTimer) clearTimeout(failTimer);
  failTimer = null;
}

async function applyProgress(): Promise<void> {
  const w = await windowApi();
  if (!w) return;
  const pct = combinedProgress(runs.values());
  const failed = pct === null && Date.now() < failedUntil;
  const state =
    pct !== null
      ? { status: w.status.Normal, progress: pct }
      : failed
        ? { status: w.status.Error, progress: 100 }
        : { status: w.status.None };
  const key = `${state.status}:${'progress' in state ? state.progress : ''}`;
  if (key === lastSent) return;
  lastSent = key;
  try {
    await w.win.setProgressBar(state);
  } catch {
    /* unsupported desktop environment: nothing to show */
  }
}

/** A run's progress (0–100), or null when it has ended or was cancelled. `key` tells concurrent runs apart. */
export function reportRunProgress(key: string, percent: number | null): void {
  if (percent === null) runs.delete(key);
  else runs.set(key, percent);
  void applyProgress();
}

/** A run failed: the taskbar shows red for a moment (unless another run is still going). */
export function reportRunFailed(): void {
  failedUntil = Date.now() + FAILED_MS;
  void applyProgress();
  if (failTimer) clearTimeout(failTimer);
  failTimer = setTimeout(() => {
    failTimer = null;
    void applyProgress();
  }, FAILED_MS + 50);
}

/** Flash the taskbar button (Windows) or bounce the dock icon once (macOS). */
export function requestAttention(): void {
  void windowApi().then(async w => {
    try {
      await w?.win.requestUserAttention(w.attention.Informational);
    } catch {
      /* not supported here */
    }
  });
}

/** Name the active workspace in the window title. */
export function setWindowTitle(workspace?: string | null): void {
  void windowApi().then(async w => {
    try {
      await w?.win.setTitle(windowTitle(workspace));
    } catch {
      /* not permitted or not supported: the default title stays */
    }
  });
}
