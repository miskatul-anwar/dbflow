/**
 * Light / dark theme. The choice is stored locally; with no stored choice the app follows the
 * operating system. The theme is applied as `data-theme` on <html>, which switches the design tokens
 * in `styles/App.css` and the palette remap in `styles/theme.css`.
 *
 * In the desktop app the window's own title bar follows too: Tauri's `Window.setTheme` (Windows; on macOS and Linux
 * the theme is app-wide). `null` hands the title bar back to the system while the user has not chosen.
 */
import { useCallback, useEffect, useState } from 'react';
import { isDesktopTauri } from '../utils/platform';
import { setStoredSetting } from '../services/settingsStore';

export type Theme = 'light' | 'dark';
export type ThemePreference = 'system' | 'light' | 'dark';
const KEY = 'dbe2.theme';
const themeListeners = new Set<() => void>();

function notifyTheme() {
  themeListeners.forEach(fn => fn());
}

export function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

function read(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null; // storage blocked
  }
}

export function themePreference(): ThemePreference {
  return read() ?? 'system';
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* ignore storage errors */
  }
  setStoredSetting(KEY, pref === 'system' ? null : pref);
  const resolved = pref === 'system' ? systemTheme() : pref;
  applyTheme(resolved);
  notifyTheme();
}

export function systemTheme(): Theme {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function currentTheme(): Theme {
  return read() ?? systemTheme();
}

/** Sets the native window theme (title bar). Desktop app only; a failure leaves the page theme as it is. */
export function syncWindowTheme(theme: Theme | null): void {
  if (!isDesktopTauri()) return;
  import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(theme))
    .catch(err => console.warn('Could not set the window theme:', err));
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  // An explicit choice also sets the title bar; with none, the system decides it (as it decides the page).
  syncWindowTheme(read() ?? null);
}

/** Apply the stored (or system) theme before the first paint. */
export function initTheme(): Theme {
  const t = currentTheme();
  applyTheme(t);
  return t;
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => currentTheme());

  // Follow the system while the user has not chosen explicitly.
  useEffect(() => {
    let mq: MediaQueryList | undefined;
    try {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
    } catch {
      return;
    }
    const onChange = () => {
      if (read() === null) {
        const t = systemTheme();
        applyTheme(t);
        setTheme(t);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const sync = () => setTheme(currentTheme());
    themeListeners.add(sync);
    return () => {
      themeListeners.delete(sync);
    };
  }, []);

  const set = useCallback((t: Theme) => {
    try {
      localStorage.setItem(KEY, t);
    } catch {
      /* the choice still applies for this session */
    }
    setStoredSetting(KEY, t);
    applyTheme(t);
    setTheme(t);
    notifyTheme();
  }, []);

  const toggle = useCallback(() => set(theme === 'dark' ? 'light' : 'dark'), [set, theme]);
  return { theme, set, toggle };
}
