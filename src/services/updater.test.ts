// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('./notify', () => ({ toast }));

import { checkForUpdate, installUpdate, startUpdateCheck } from './updater';

const update = (over: Partial<{ version: string; downloadAndInstall: () => Promise<void> }> = {}) => ({
  version: '7.2.0',
  downloadAndInstall: vi.fn(async () => {}),
  ...over,
});

afterEach(() => toast.mockReset());

describe('in-app updates', () => {
  it('offers a newer version in a toast that stays until dismissed', async () => {
    const u = update();
    const found = await checkForUpdate({ check: async () => u, relaunch: vi.fn(), isBusy: () => false });
    expect(found).toBe(u);
    expect(toast).toHaveBeenCalledWith('info', 'DB2E 7.2.0 is ready', expect.objectContaining({ sticky: true, action: expect.objectContaining({ label: 'Update' }) }));
  });

  it('says nothing when the app is up to date or the check fails (offline, no release yet)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    expect(await checkForUpdate({ check: async () => null, relaunch: vi.fn(), isBusy: () => false })).toBeNull();
    expect(await checkForUpdate({ check: async () => Promise.reject(new Error('offline')), relaunch: vi.fn(), isBusy: () => false })).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it('installs, then restarts', async () => {
    const order: string[] = [];
    const u = update({ downloadAndInstall: vi.fn(async () => void order.push('install')) });
    const relaunch = vi.fn(async () => void order.push('restart'));
    await expect(installUpdate(u, { relaunch, isBusy: () => false })).resolves.toBe(true);
    expect(order).toEqual(['install', 'restart']);
  });

  it('never cuts a running pipeline short', async () => {
    const u = update();
    const relaunch = vi.fn();
    await expect(installUpdate(u, { relaunch, isBusy: () => true })).resolves.toBe(false);
    expect(u.downloadAndInstall).not.toHaveBeenCalled();
    expect(relaunch).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('warning', expect.stringContaining('Finish or cancel'));
  });

  it('reports a failed install and does not restart', async () => {
    const u = update({ downloadAndInstall: vi.fn(async () => Promise.reject(new Error('signature mismatch'))) });
    const relaunch = vi.fn();
    await expect(installUpdate(u, { relaunch, isBusy: () => false })).resolves.toBe(false);
    expect(relaunch).not.toHaveBeenCalled();
    expect(toast).toHaveBeenLastCalledWith('error', expect.stringContaining('signature mismatch'));
  });

  it('does not check outside the installed desktop app', () => {
    const stop = startUpdateCheck(() => false);
    expect(typeof stop).toBe('function');
    stop();
  });
});
