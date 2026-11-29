/**
 * The macOS menu bar's items that the page handles (src-tauri/src/shell.rs sends them as a `menu` event with the item
 * id). "Open Workflow…", "Add Files…" and the Help links are handled natively and never reach the page.
 */
import { isTauriMobile } from '../utils/platform';
import { runWorkspaceCommand } from './workspaceCommands';

/** The page-level actions the menu can trigger. */
export interface ShellActions {
  newWorkspace: () => void;
  closeWorkspace: () => void;
}

/** Window event the theme switch listens to (it owns the theme state). */
export const TOGGLE_THEME_EVENT = 'db2e:toggle-theme';

/** Perform a menu item; false for an id the page does not know. */
export function dispatchMenu(id: string, actions: ShellActions): boolean {
  switch (id) {
    case 'new-workspace':
      actions.newWorkspace();
      return true;
    case 'close-workspace':
      actions.closeWorkspace();
      return true;
    case 'save-workflow':
      return runWorkspaceCommand('saveWorkflow');
    case 'toggle-sidebar':
      return runWorkspaceCommand('toggleSidebar');
    case 'toggle-theme':
      window.dispatchEvent(new Event(TOGGLE_THEME_EVENT));
      return true;
    default:
      return false;
  }
}

/** Listen for menu items (desktop app only); returns the function that stops listening. */
export async function listenToMenu(onItem: (id: string) => void): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window) || isTauriMobile()) return () => {};
  try {
    const { listen } = await import('@tauri-apps/api/event');
    return await listen<string>('menu', e => onItem(e.payload));
  } catch {
    return () => {};
  }
}
