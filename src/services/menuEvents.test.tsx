// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { dispatchMenu, listenToMenu } from './menuEvents';
import { registerWorkspaceCommands, runWorkspaceCommand } from './workspaceCommands';
import { applyShellInfo, menuOwnsShortcuts, overlayTitleBar, shellMaterial } from './shellInfo';
import { useThemeMenuToggle } from '../theme/useThemeMenuToggle';

function MenuThemeHost() {
  useThemeMenuToggle();
  return null;
}

const shell = (value: unknown) => ((window as unknown as Record<string, unknown>).__DBE2_SHELL__ = value);

afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__DBE2_SHELL__;
  delete document.documentElement.dataset.material;
  delete document.documentElement.dataset.platform;
});

describe('menu bar items', () => {
  it('runs page actions and the commands of the workspace on screen', () => {
    const actions = { newWorkspace: vi.fn(), closeWorkspace: vi.fn() };
    const ws = { saveWorkflow: vi.fn(), toggleSidebar: vi.fn() };
    const stop = registerWorkspaceCommands(ws);
    expect(dispatchMenu('new-workspace', actions)).toBe(true);
    expect(dispatchMenu('close-workspace', actions)).toBe(true);
    expect(dispatchMenu('save-workflow', actions)).toBe(true);
    expect(dispatchMenu('toggle-sidebar', actions)).toBe(true);
    expect(actions.newWorkspace).toHaveBeenCalledTimes(1);
    expect(actions.closeWorkspace).toHaveBeenCalledTimes(1);
    expect(ws.saveWorkflow).toHaveBeenCalledTimes(1);
    expect(ws.toggleSidebar).toHaveBeenCalledTimes(1);
    expect(dispatchMenu('something-else', actions)).toBe(false);
    stop();
    expect(runWorkspaceCommand('saveWorkflow')).toBe(false); // no workspace registered: nothing runs
  });

  it('only the latest workspace on screen takes commands; an old one stopping does not remove it', () => {
    const first = { saveWorkflow: vi.fn(), toggleSidebar: vi.fn() };
    const second = { saveWorkflow: vi.fn(), toggleSidebar: vi.fn() };
    const stopFirst = registerWorkspaceCommands(first);
    registerWorkspaceCommands(second);
    stopFirst();
    runWorkspaceCommand('saveWorkflow');
    expect(first.saveWorkflow).not.toHaveBeenCalled();
    expect(second.saveWorkflow).toHaveBeenCalledTimes(1);
  });

  it('"Toggle Dark Mode" flips the theme from any page', () => {
    render(<MenuThemeHost />);
    const before = document.documentElement.dataset.theme;
    act(() => {
      dispatchMenu('toggle-theme', { newWorkspace: vi.fn(), closeWorkspace: vi.fn() });
    });
    expect(document.documentElement.dataset.theme).toBeDefined();
    expect(document.documentElement.dataset.theme).not.toBe(before);
  });

  it('listens only in the desktop app', async () => {
    const stop = await listenToMenu(() => {});
    expect(typeof stop).toBe('function');
    stop();
  });
});

describe('window material', () => {
  it('marks <html> for the material and platform the native window announced', () => {
    shell({ material: 'mica', platform: 'windows' });
    applyShellInfo();
    expect(document.documentElement.dataset.material).toBe('mica');
    expect(document.documentElement.dataset.platform).toBe('windows');
    expect(overlayTitleBar()).toBe(false);
    expect(menuOwnsShortcuts()).toBe(false);
  });

  it('on macOS the title bar overlays the tab strip and the menu bar owns the shortcuts', () => {
    shell({ material: 'vibrancy', platform: 'macos' });
    expect(overlayTitleBar()).toBe(true);
    expect(menuOwnsShortcuts()).toBe(true);
  });

  it('changes nothing in a browser or for an unknown material', () => {
    applyShellInfo();
    expect(document.documentElement.dataset.material).toBeUndefined();
    shell({ material: 'acrylic', platform: 'windows' });
    expect(shellMaterial()).toBe('');
    applyShellInfo();
    expect(document.documentElement.dataset.material).toBeUndefined();
  });
});
