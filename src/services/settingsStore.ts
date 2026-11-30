/**
 * Persistent settings backed by `tauri-plugin-store` (`settings.json` in `$APPDATA`) inside Tauri.
 * In browsers or unit tests without Tauri IPC, calls are safe no-ops and callers fall back to `localStorage`.
 */
import type { Store } from '@tauri-apps/plugin-store';
import { inTauri } from '../utils/platform';

const STORE_FILE = 'settings.json';
let storePromise: Promise<Store | null> | null = null;

function getStore(): Promise<Store | null> {
  if (!inTauri()) return Promise.resolve(null);
  storePromise ??= import('@tauri-apps/plugin-store')
    .then(({ load }) => load(STORE_FILE, { defaults: {}, autoSave: 150 }))
    .catch(() => null);
  return storePromise;
}

export async function getStoredSetting<T>(key: string): Promise<T | undefined> {
  const store = await getStore();
  if (!store) return undefined;
  try {
    return await store.get<T>(key);
  } catch {
    return undefined;
  }
}

export function setStoredSetting(key: string, value: unknown): void {
  if (!inTauri()) return;
  void getStore().then(async store => {
    if (!store) return;
    try {
      await store.set(key, value);
    } catch {
      /* ignore unavailable IPC (e.g. mocked tests) */
    }
  });
}
