/**
 * The uploaded files of a workspace, as an ordered list.
 * Which files are accepted (supported type, no duplicates) and which names are valid is decided by the engine
 * (`crates/dbe2-core/src/file_list.rs`, through the backend); this module only wraps browser `File` objects, keeps
 * native desktop path bindings, and formats names and sizes for display.
 */
import { call } from '../services/api/backend';
import { attachNativePath, getNativePath } from '../services/nativeFiles';
import type { AddFilesPlan, FileMeta, RenameValidation } from '../types/generated';

export interface AddResult {
  files: File[];
  added: File[];
  /** Already in the list (same name, size and modification time). */
  duplicates: File[];
  /** Not a CSV or spreadsheet. */
  unsupported: File[];
}

const toMeta = (f: File): FileMeta => ({
  name: f.name,
  size: f.size,
  lastModified: f.lastModified,
  mimeType: f.type,
});

/** Appends the files the pipeline can read, skipping ones already in the list. Several at once or one by one. */
export async function addFiles(list: File[], incoming: File[]): Promise<AddResult> {
  const plan = await call<AddFilesPlan>('fileList.planAddFiles', list.map(toMeta), incoming.map(toMeta));
  const added = plan.addedIndices.map(i => incoming[i]);
  const duplicates = plan.duplicateIndices.map(i => incoming[i]);
  const unsupported = plan.unsupportedIndices.map(i => incoming[i]);
  return { files: [...list, ...added], added, duplicates, unsupported };
}

/** The trailing extension with its dot (`.csv`), or empty; a leading dot alone is not one. Display only. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
}

/** The name without its extension. Display only. */
export function baseNameOf(name: string): string {
  const ext = extensionOf(name);
  return ext ? name.slice(0, name.length - ext.length) : name;
}

export type RenameResult = { files: File[]; error?: undefined } | { files?: undefined; error: string };

/**
 * Renames a file. The extension is kept (it tells the engine how to read the file), so `newName` may be given with or
 * without it. Names must be unique within the workspace, ignoring case.
 */
export async function renameFile(list: File[], index: number, newName: string): Promise<RenameResult> {
  const res = await call<RenameValidation>(
    'fileList.validateRename',
    list.map(f => f.name),
    index,
    newName,
  );
  if (!res.ok) return { error: res.error ?? 'Invalid file name.' };
  if (res.unchanged || !res.name) return { files: list };

  const file = list[index];
  const renamed = new File([file], res.name, { type: file.type, lastModified: file.lastModified });
  const nativePath = getNativePath(file);
  if (nativePath) {
    Object.defineProperty(renamed, 'size', { value: file.size, configurable: true });
    attachNativePath(renamed, nativePath, file.size);
  }
  return { files: list.map((f, i) => (i === index ? renamed : f)) };
}

/** Puts `replacement` in the place of the file at `index` (same position, so the merge order is kept). */
export function replaceFile(list: File[], index: number, replacement: File): File[] {
  if (!list[index]) return list;
  return list.map((f, i) => (i === index ? replacement : f));
}

/** Moves a file one place up (-1) or down (+1). */
export function moveFile(list: File[], index: number, by: -1 | 1): File[] {
  const to = index + by;
  if (!list[index] || to < 0 || to >= list.length) return list;
  const files = [...list];
  [files[index], files[to]] = [files[to], files[index]];
  return files;
}

export function removeFile(list: File[], index: number): File[] {
  return list.filter((_, i) => i !== index);
}

/** `512 B`, `1.5 KB`, `12 KB`, `3.4 MB`. Display only. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Whether the engine can read this file (CSV or a spreadsheet). */
export function isSupportedInput(file: File): Promise<boolean> {
  return call<boolean>('fileList.isSupportedInputName', file.name, file.type);
}
