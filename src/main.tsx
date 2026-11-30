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
import { hydrateUserSettings, modelNamingChosen, setModelNaming } from './services/naming/userNames';
import './styles/theme.css';
import { initTheme } from './theme/theme';
import { applyShellInfo } from './services/shellInfo';
import { initEngine } from './engine';

// Set data-theme before the first render so there is no flash of the wrong theme.
initTheme();
// Desktop app on Windows 11 / macOS: let the window material show through the tab strip.
applyShellInfo();
// Hydrate persisted Tauri store settings into the synchronous localStorage cache.
void hydrateUserSettings();

// Lazy-load both desktop and mobile shells so they evaluate after `initEngine()` loads WASM.
const App = lazy(() => import('./App'));
const MobileApp = lazy(() => import('./mobile/MobileApp'));
const mobile = wantsMobileUi();
// On a phone the naming model is slow, so names come from key columns until the user switches it on.
if (mobile && !modelNamingChosen()) setModelNaming(false);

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

// The Rust engine (WebAssembly build) serves the small synchronous calls the UI makes (workflow
// rules, diagram builders, relation signatures); full runs use the native engine in the desktop app.
initEngine().then(render, err => {
  console.error('Failed to load the DB2E engine', err);
  render();
});
