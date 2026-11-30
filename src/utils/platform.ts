/**
 * Runtime platform detection backed by `@tauri-apps/api/core::isTauri()` and `@tauri-apps/plugin-os`.
 */
import { isTauri } from '@tauri-apps/api/core';
import { platform as tauriOsPlatform } from '@tauri-apps/plugin-os';

/** True when running inside any Tauri WebView (desktop or mobile). Never throws. */
export function inTauri(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri() || '__TAURI_INTERNALS__' in window;
  } catch {
    return '__TAURI_INTERNALS__' in window;
  }
}

/** True inside the Tauri mobile app (Android or iOS), as opposed to a browser or the desktop app. */
export function isTauriMobile(): boolean {
  if (!inTauri()) return false;
  // Real Tauri runtimes populate `__TAURI_OS_PLUGIN_INTERNALS__` via `tauri-plugin-os`.
  if (typeof window !== 'undefined' && '__TAURI_OS_PLUGIN_INTERNALS__' in window) {
    try {
      const p = tauriOsPlatform();
      return p === 'android' || p === 'ios';
    } catch {
      /* fall through to user-agent fallback for tests/older shells */
    }
  }
  return typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);
}

/** True inside the desktop Tauri app (Windows, macOS or Linux). */
export function isDesktopTauri(): boolean {
  return inTauri() && !isTauriMobile();
}

/**
 * Whether to show the phone interface: in the mobile app, or in a browser with `?ui=mobile` (for development and
 * tests). The desktop app and the browser build otherwise keep the desktop interface.
 */
export function wantsMobileUi(): boolean {
  if (isTauriMobile()) return true;
  try {
    return new URLSearchParams(window.location.search).get('ui') === 'mobile';
  } catch {
    return false;
  }
}
