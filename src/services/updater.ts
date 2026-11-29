/**
 * In-app updates (desktop app): a few seconds after launch the app asks GitHub for the latest release's manifest
 * (latest.json, built by the release workflow). When a newer, correctly signed version exists, a toast stays until
 * dismissed: "DB2E 7.2.0 is ready" with an Update button that downloads it, installs it and restarts the app.
 *
 * A run in progress is never cut short: Update then asks the user to finish or cancel it first. Android and
 * .deb/.rpm installs update through the download page instead. Never throws.
 */
import { isTauriMobile } from '../utils/platform';
import { toast } from './notify';

/** What the updater plugin returns for an available update (the part used here). */
export interface AvailableUpdate {
  version: string;
  downloadAndInstall: () => Promise<void>;
}

export interface UpdaterDeps {
  check: () => Promise<AvailableUpdate | null>;
  relaunch: () => Promise<void>;
  /** A pipeline is running in some workspace. */
  isBusy: () => boolean;
}

/** How long after launch the check runs, so it never competes with the first paint. */
export const CHECK_DELAY_MS = 5000;

/** Install, then restart; refuses while a run is in progress. Resolves to whether it went ahead. */
export async function installUpdate(update: AvailableUpdate, deps: Pick<UpdaterDeps, 'relaunch' | 'isBusy'>): Promise<boolean> {
  if (deps.isBusy()) {
    toast('warning', 'Finish or cancel the running pipeline first, then update.');
    return false;
  }
  toast('info', `Downloading DB2E ${update.version}…`, { sticky: true });
  try {
    await update.downloadAndInstall();
    await deps.relaunch();
    return true;
  } catch (err) {
    toast('error', `The update could not be installed: ${String(err)}`);
    return false;
  }
}

/** Ask for an update once; offer it in a toast. A failed check (offline, no release yet) stays silent. */
export async function checkForUpdate(deps: UpdaterDeps): Promise<AvailableUpdate | null> {
  let update: AvailableUpdate | null;
  try {
    update = await deps.check();
  } catch (err) {
    console.info('Update check skipped:', err);
    return null;
  }
  if (!update) return null;
  const found = update;
  toast('info', `DB2E ${found.version} is ready`, {
    description: 'Installs and restarts the app.',
    sticky: true,
    action: { label: 'Update', onClick: () => void installUpdate(found, deps) },
  });
  return found;
}

/** Start the delayed check in the installed desktop app; returns the function that cancels it. */
export function startUpdateCheck(isBusy: () => boolean): () => void {
  const desktopApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && !isTauriMobile();
  if (!desktopApp || !import.meta.env.PROD) return () => {};
  const timer = setTimeout(() => {
    void Promise.all([import('@tauri-apps/plugin-updater'), import('@tauri-apps/plugin-process')])
      .then(([{ check }, { relaunch }]) => checkForUpdate({ check, relaunch, isBusy }))
      .catch(err => console.info('Updates are unavailable:', err));
  }, CHECK_DELAY_MS);
  return () => clearTimeout(timer);
}
