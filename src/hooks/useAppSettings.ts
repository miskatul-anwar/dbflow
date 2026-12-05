import { useCallback, useEffect, useState } from 'react';
import {
  activeSettingsPreset,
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
  const [activePreset, setActivePreset] = useState(activeSettingsPreset);

  useEffect(() => {
    const sync = () => {
      setSettings(loadAppSettings());
      setActivePreset(activeSettingsPreset());
    };
    const unsubSettings = subscribeAppSettings(sync);
    const unsubNaming = subscribeModelNaming(() => {
      const want = modelNamingEnabled() ? 'model' : 'rules';
      const cur = loadAppSettings();
      if (cur.namingMode !== want) {
        void saveAppSettings({ namingMode: want });
      }
    });
    const unsubTheme = subscribeTheme(() => {
      const want = themePreference();
      const cur = loadAppSettings();
      if (cur.theme !== want) {
        void saveAppSettings({ theme: want });
      }
    });
    return () => {
      unsubSettings();
      unsubNaming();
      unsubTheme();
    };
  }, []);

  const update = useCallback((patch: Partial<AppSettings>) => {
    void saveAppSettings(patch);
  }, []);

  const applyPreset = useCallback((id: SettingsPresetId) => {
    void applySettingsPreset(id);
  }, []);

  const reset = useCallback(() => {
    void resetAppSettings();
  }, []);

  return { settings, activePreset, update, applyPreset, reset };
}
