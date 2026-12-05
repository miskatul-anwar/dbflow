/** The engine's settings defaults and presets (`settings.catalog`), held for synchronous reading. */
import type { AppSettings, SettingsPresetId } from './appSettings';

export interface SettingsPreset {
  id: SettingsPresetId;
  label: string;
  audience: string;
  description: string;
}

export interface SettingsCatalog {
  defaults: AppSettings;
  presets: SettingsPreset[];
}

export const DEFAULT_APP_SETTINGS = {} as AppSettings;
export const SETTINGS_PRESETS: SettingsPreset[] = [];

export function fillSettingsCatalog({ defaults, presets }: SettingsCatalog): void {
  Object.assign(DEFAULT_APP_SETTINGS, defaults);
  SETTINGS_PRESETS.splice(0, SETTINGS_PRESETS.length, ...presets);
}
