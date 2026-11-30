/**
 * Names the user typed and the on-device naming switch, remembered on this machine (localStorage) by relation signature,
 * i.e. table + columns + key. The same set of columns is found again on the next run and keeps the user's name.
 */
import { isTauriMobile } from '../../utils/platform';
import { getStoredSetting, setStoredSetting } from '../settingsStore';

const NAMES_KEY = 'db2e.relationNames';
const MODEL_KEY = 'db2e.modelNaming';

/** Hydrate `localStorage` cache from Tauri's disk-backed `settings.json` store on startup. */
export async function hydrateUserSettings(): Promise<void> {
  const [names, model] = await Promise.all([
    getStoredSetting<Record<string, string>>(NAMES_KEY),
    getStoredSetting<'on' | 'off'>(MODEL_KEY),
  ]);
  try {
    if (names && typeof names === 'object') {
      const merged = { ...loadUserNames(), ...names };
      localStorage.setItem(NAMES_KEY, JSON.stringify(merged));
    }
    if (model === 'on' || model === 'off') {
      localStorage.setItem(MODEL_KEY, model);
      namingListeners.forEach(l => l());
    }
  } catch {
    /* ignore storage errors */
  }
}

export function loadUserNames(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveUserName(signature: string, name: string): void {
  const all = loadUserNames();
  if (name.trim()) all[signature] = name.trim();
  else delete all[signature];
  try {
    localStorage.setItem(NAMES_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: the name lasts for this session only */
  }
  setStoredSetting(NAMES_KEY, all);
}

const namingListeners = new Set<() => void>();
/** The switch when storage is unavailable (private window): kept for this session. */
let memoryChoice: boolean | null = null;

/** Called whenever the naming switch changes (every workspace shows the same switch). */
export function subscribeModelNaming(listener: () => void): () => void {
  namingListeners.add(listener);
  return () => {
    namingListeners.delete(listener);
  };
}

/**
 * Whether this build can run the naming model. Not in the phone app: the model (about 390 MB) needs more memory than
 * Android gives an app's WebView, which Android then kills, closing the app; the Android package leaves it out.
 */
export function modelNamingAvailable(): boolean {
  return !isTauriMobile();
}

/** True when the on-device model names new relations; false when names are built from the key columns. */
export function modelNamingEnabled(): boolean {
  if (!modelNamingAvailable()) return false;
  try {
    return localStorage.getItem(MODEL_KEY) !== 'off';
  } catch {
    return memoryChoice ?? true;
  }
}

/** True once the user has chosen (the switch was used on this device). */
export function modelNamingChosen(): boolean {
  try {
    return localStorage.getItem(MODEL_KEY) !== null;
  } catch {
    return memoryChoice !== null;
  }
}

export function setModelNaming(on: boolean): void {
  const value = on ? 'on' : 'off';
  try {
    localStorage.setItem(MODEL_KEY, value);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
    memoryChoice = on;
  }
  setStoredSetting(MODEL_KEY, value);
  namingListeners.forEach(l => l());
}
