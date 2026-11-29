/**
 * What the native window announced before the page loaded (`window.__DB2E_SHELL__`, set by src-tauri/src/shell.rs):
 * the material behind the tab strip ("mica" on Windows 11, "vibrancy" on macOS, "" elsewhere) and the platform.
 * Absent in a browser and in older builds, where everything below reports "none".
 */
export type Material = '' | 'mica' | 'vibrancy';

interface ShellInfo {
  material: Material;
  platform: string;
}

function read(): ShellInfo {
  const raw = typeof window !== 'undefined' ? (window as unknown as { __DB2E_SHELL__?: Partial<ShellInfo> }).__DB2E_SHELL__ : undefined;
  const material = raw?.material === 'mica' || raw?.material === 'vibrancy' ? raw.material : '';
  return { material, platform: typeof raw?.platform === 'string' ? raw.platform : '' };
}

export const shellMaterial = (): Material => read().material;
export const shellPlatform = (): string => read().platform;

/** macOS app: the title bar is overlaid on the tab strip (the strip moves the window and leaves room for its buttons). */
export const overlayTitleBar = (): boolean => shellPlatform() === 'macos' && shellMaterial() === 'vibrancy';

/** macOS app: the menu bar owns ⌘T, ⌘W, ⌘O, ⌘S…, so the page must not handle those keys a second time. */
export const menuOwnsShortcuts = (): boolean => shellPlatform() === 'macos';

/** Mark <html> so the CSS lets the material through the tab strip (and nowhere else). Call before the first render. */
export function applyShellInfo(root: HTMLElement = document.documentElement): void {
  const { material, platform } = read();
  if (material) root.dataset.material = material;
  else delete root.dataset.material;
  if (platform) root.dataset.platform = platform;
}
