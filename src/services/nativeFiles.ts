/**
 * Zero-copy native file references for the desktop Tauri app.
 *
 * When a file arrives via OS drag-drop, native file picker (`pick_data_files`), or "Open with DBE₂",
 * Rust authorizes its path in `Engine::allowed_paths`. Storing the OS path in a WeakMap keyed by the
 * `File` handle lets `engineClient.ts` call `engine_upload_path` so Rust reads the bytes directly
 * from disk on a blocking thread with zero JS memory copy or IPC byte transfer.
 */
import { isDesktopTauri } from '../utils/platform';

export interface NativeFileMeta {
  path: string;
  name: string;
  size: number;
  lastModified: number;
}

const nativePaths = new WeakMap<File, string>();
const nativeSizes = new WeakMap<File, number>();

const LEGACY_SHEETJS_ONLY = new Set(['xlsb', 'xml', 'fods']);

export function attachNativePath(file: File, path: string, actualSize?: number): File {
  nativePaths.set(file, path);
  if (typeof actualSize === 'number') nativeSizes.set(file, actualSize);
  return file;
}

export function getNativePath(file: File): string | undefined {
  return nativePaths.get(file);
}

/** True when Rust's native reader handles this format directly without needing the JS SheetJS fallback. */
export function canReadNativePathDirectly(file: File): boolean {
  if (!nativePaths.has(file)) return false;
  const dot = file.name.lastIndexOf('.');
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  return !LEGACY_SHEETJS_ONLY.has(ext);
}

/** Create a lightweight `File` proxy backed by a native disk path (0 bytes copied into JS). */
export function createNativeFileProxy(meta: NativeFileMeta, mime = ''): File {
  const file = new File([], meta.name, { type: mime, lastModified: meta.lastModified });
  Object.defineProperty(file, 'size', { value: meta.size, configurable: true });
  return attachNativePath(file, meta.path, meta.size);
}

/** Read bytes from Rust on demand when a zero-copy `File` proxy needs its contents in JS (e.g. "Save a copy"). */
export async function readNativeFileBlob(file: File): Promise<Blob> {
  const path = nativePaths.get(file);
  if (!path || (file.size === 0 && !nativeSizes.has(file))) return file;
  // If the File already holds its own bytes (e.g. opened via read_opened_file), avoid an extra IPC call.
  const actualBytes = await file.arrayBuffer();
  if (actualBytes.byteLength > 0) return file;
  const { invoke } = await import('@tauri-apps/api/core');
  const buf = await invoke<ArrayBuffer>('read_allowed_file', { path });
  return new Blob([buf], { type: file.type || 'application/octet-stream' });
}

/** Open the native desktop file picker; returns `null` outside desktop Tauri or if unavailable. */
export async function pickNativeDataFiles(multiple: boolean): Promise<File[] | null> {
  if (!isDesktopTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const items = await invoke<NativeFileMeta[]>('pick_data_files', { multiple });
    return items.map(meta => createNativeFileProxy(meta));
  } catch {
    return null;
  }
}
