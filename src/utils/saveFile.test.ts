// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const save = vi.fn();
const writeFile = vi.fn();
const { invoke, toast, revealItemInDir } = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: vi.fn(),
  revealItemInDir: vi.fn(async (_path: string) => {}),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile }));
// saveFile imports the notifier eagerly, so its mock must exist before the hoisted vi.mock runs.
vi.mock('../services/notify', () => ({ toast }));
vi.mock('@tauri-apps/plugin-opener', () => ({ revealItemInDir }));
vi.mock('@tauri-apps/api/path', () => ({
  downloadDir: async () => '/home/me/Downloads',
  join: async (...parts: string[]) => parts.join('/'),
}));

import { createNativeFileProxy } from '../services/nativeFiles';
import { baseName, isTauriMobile, saveFile, saveFileInBackground, saveFolder } from './saveFile';

const ua = (value: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(value);
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';

describe('saveFile', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    save.mockReset();
    writeFile.mockReset();
    invoke.mockReset();
    toast.mockReset();
    revealItemInDir.mockClear();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });

  it('falls back to a download link in a browser without a save picker', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    expect(isTauriMobile()).toBe(false);
    await expect(saveFile('schema.sql', 'CREATE TABLE t (id int);', 'application/sql')).resolves.toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("asks where to save in a browser with a save picker, and writes there", async () => {
    const write = vi.fn();
    const close = vi.fn();
    const picker = vi.fn(async () => ({ createWritable: async () => ({ write, close }) }));
    (window as unknown as Record<string, unknown>).showSaveFilePicker = picker;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await expect(saveFile('erd.svg', '<svg/>', 'image/svg+xml')).resolves.toBe(true);
    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'erd.svg',
      types: [{ description: 'SVG file', accept: { 'image/svg+xml': ['.svg'] } }],
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
  });

  it('discards an unfinished write and reports the failure', async () => {
    const abort = vi.fn(async () => {});
    const write = vi.fn(async () => Promise.reject(new Error('disk full')));
    (window as unknown as Record<string, unknown>).showSaveFilePicker = vi.fn(async () => ({
      createWritable: async () => ({ write, close: vi.fn(), abort }),
    }));
    await expect(saveFile('data.csv', 'a,b')).rejects.toThrow('disk full');
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('saves nothing when the browser save picker is cancelled', async () => {
    const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    (window as unknown as Record<string, unknown>).showSaveFilePicker = vi.fn(async () => Promise.reject(abort));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await expect(saveFile('report.pdf', new Blob(['%PDF'], { type: 'application/pdf' }))).resolves.toBe(false);
    expect(click).not.toHaveBeenCalled();
  });

  it('asks where to save in the desktop app, starting in Downloads, and writes the bytes there', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    save.mockResolvedValue('/home/me/Documents/report.pdf');
    await expect(saveFile('report.pdf', 'abc', 'application/pdf')).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith({
      defaultPath: '/home/me/Downloads/report.pdf',
      filters: [{ name: 'PDF file', extensions: ['pdf'] }],
    });
    expect(writeFile).toHaveBeenCalledWith('/home/me/Documents/report.pdf', new Uint8Array([97, 98, 99]));
  });

  it('offers "Show in folder" after a desktop save, which opens the file manager on the saved file', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    save.mockResolvedValue('C:\\Users\\me\\Documents\\schema.sql');
    await saveFile('schema.sql', 'abc');
    expect(toast).toHaveBeenCalledWith('success', 'Saved schema.sql', {
      action: { label: 'Show in folder', onClick: expect.any(Function) },
    });
    toast.mock.calls[0][2].action.onClick();
    await vi.waitFor(() => expect(revealItemInDir).toHaveBeenCalledWith('C:\\Users\\me\\Documents\\schema.sql'));
  });

  it('says so in a toast when a background save fails', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.spyOn(console, 'error').mockImplementation(() => {});
    save.mockResolvedValue('/home/me/a.csv');
    writeFile.mockRejectedValue(new Error('read-only'));
    saveFileInBackground('a.csv', 'x');
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('error', 'Could not save a.csv.'));
  });

  it('takes the file name from Windows and Unix paths', () => {
    expect(baseName('C:\\Users\\me\\out.pdf')).toBe('out.pdf');
    expect(baseName('/home/me/out.pdf')).toBe('out.pdf');
    expect(baseName('out.pdf')).toBe('out.pdf');
  });

  it('asks where to save and writes the bytes in the Android app', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    ua(ANDROID);
    expect(isTauriMobile()).toBe(true);
    save.mockResolvedValue('content://downloads/schema.sql');
    await expect(saveFile('schema.sql', 'abc')).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith({ defaultPath: 'schema.sql' });
    expect(writeFile).toHaveBeenCalledWith('content://downloads/schema.sql', new Uint8Array([97, 98, 99]));
    expect(toast).not.toHaveBeenCalled(); // Android has no folder to show
  });

  it('writes nothing when the save picker is cancelled', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    ua(ANDROID);
    save.mockResolvedValue(null);
    await expect(saveFile('a.csv', 'x')).resolves.toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('copies OS-authorized files directly in Rust without loading bytes into JS', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue('C:\\Users\\me\\Downloads\\copy.csv');
    const proxy = createNativeFileProxy({
      path: 'C:\\Data\\big.csv',
      name: 'big.csv',
      size: 50_000_000,
      lastModified: 1700000000000,
    });
    await expect(saveFile('copy.csv', proxy)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith('copy_allowed_file', {
      path: 'C:\\Data\\big.csv',
      suggestedName: 'copy.csv',
    });
    expect(writeFile).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('success', 'Saved copy.csv', {
      action: { label: 'Show in folder', onClick: expect.any(Function) },
    });
  });

  it('exports a batch of generated files in one Rust command', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue({ dir: 'C:\\Users\\me\\Export', count: 2 });
    const items = [
      { name: 'schema.sql', type: 'sql', content: 'CREATE TABLE t (id INT);' },
      { name: 'users.csv', type: 'csv', content: [{ id: 1 }] },
    ];
    await expect(saveFolder(items)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith('export_files_to_folder', { files: items });
    expect(toast).toHaveBeenCalledWith('success', 'Exported 2 files to Export', {
      action: { label: 'Show in folder', onClick: expect.any(Function) },
    });
  });
});
