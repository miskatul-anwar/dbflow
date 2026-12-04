import { useCallback, useEffect, useState } from 'react';
import {
  applySettingsPreset,
  loadAppSettings,
  resetAppSettings,
  saveAppSettings,
  subscribeAppSettings,
  type AppSettings,
  type SettingsPresetId,
} from '../services/appSettings';
import { subscribeModelNaming, modelNamingEnabled } from '../services/naming/userNames';
import { subscribeTheme, themePreference } from '../theme/theme';

/** Live workspace-agnostic settings hook shared across pipeline, output, ERD, and Settings page. */
export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());

  useEffect(() => {
    const sync = () => setSettings(loadAppSettings());
    const unsubSettings = subscribeAppSettings(sync);
    const unsubNaming = subscribeModelNaming(() => {
      const want = modelNamingEnabled() ? 'model' : 'rules';
      const cur = loadAppSettings();
      if (cur.namingMode !== want) {
        saveAppSettings({ namingMode: want });
      }
    });
    const unsubTheme = subscribeTheme(() => {
      const want = themePreference();
      const cur = loadAppSettings();
      if (cur.theme !== want) {
        saveAppSettings({ theme: want });
      }
    });
    return () => {
      unsubSettings();
      unsubNaming();
      unsubTheme();
    };
  }, []);

  const update = useCallback((patch: Partial<AppSettings>) => {
    setSettings(saveAppSettings(patch));
  }, []);

  const applyPreset = useCallback((id: SettingsPresetId) => {
    setSettings(applySettingsPreset(id));
  }, []);

  const reset = useCallback(() => {
    setSettings(resetAppSettings());
  }, []);

  return { settings, update, applyPreset, reset };
}
