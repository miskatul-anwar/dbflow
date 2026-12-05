import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@xyflow/react/dist/style.css';

import React, { lazy, Suspense } from 'react';
import { MotionConfig } from 'framer-motion';
import { TitleTooltips } from './components/ui/TitleTooltips';
import { Toaster } from './components/ui/sonner';
import ReactDOM from 'react-dom/client';
import { wantsMobileUi } from './utils/platform';
import { hydrateUserSettings } from './services/naming/userNames';
import { initAppSettings, hydrateAppSettings } from './services/appSettings';
import './styles/theme.css';
import { initTheme } from './theme/theme';
import { applyShellInfo } from './services/shellInfo';
import { initEngine } from './engine';
import { inTauri } from './utils/platform';
import { loadOperationsCatalog } from './config/operations';

// Set data-theme before the first render so there is no flash of the wrong theme.
initTheme();
// Desktop app on Windows 11 / macOS: let the window material show through the tab strip.
applyShellInfo();
// Hydrate persisted Tauri store settings into the synchronous localStorage cache.
void hydrateUserSettings();

// Lazy-load both desktop and mobile shells so they evaluate after the engine (and its catalog) is ready.
const App = lazy(() => import('./App'));
const MobileApp = lazy(() => import('./mobile/MobileApp'));
const mobile = wantsMobileUi();

const root = ReactDOM.createRoot(document.getElementById('root')!);
const render = () =>
  root.render(
    <React.StrictMode>
      {/* Every animation follows the system's reduce-motion setting. */}
      <MotionConfig reducedMotion="user">
        <Suspense fallback={null}>
          {mobile ? <MobileApp /> : <App />}
        </Suspense>
        {/* Every `title` shows as the app's own tooltip, not the system's. */}
        <TitleTooltips />
        {/* In-app feedback; system notifications are only for work that finishes while the user is away. */}
        <Toaster mobile={mobile} />
      </MotionConfig>
    </React.StrictMode>
  );

// The desktop and Android apps talk only to the native backend: the WebAssembly engine is never loaded there.
// The browser build loads it as its stand-in backend.
const ready = inTauri() ? loadOperationsCatalog() : initEngine();
const settingsReady = async () => {
  await initAppSettings();
  void hydrateAppSettings();
};
ready.then(settingsReady).then(render, err => {
  console.error('Failed to start the DBE₂ engine', err);
  render();
});
