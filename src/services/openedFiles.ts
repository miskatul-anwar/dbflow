/**
 * Files opened from the operating system: "Open with DB2E", a double-click on an associated .csv/.xlsx/.xls, or a
 * file dropped on the app's icon. They go to the workspace on screen: data files to its file list (as if added in the
 * Files sidebar), a saved workflow (.json) is loaded as its pipeline.
 *
 * The native side queues the paths and only lets the UI read those (each once); the `opened-paths` event just says
 * "take them", so a path is never delivered twice. Desktop app only.
 */
import { isDesktopTauri } from '../utils/platform';
import { createNativeFileProxy, type NativeFileMeta } from './nativeFiles';
import { toast } from './notify';

export interface OpenedFilesHandler {
  /** Add data files to the workspace's file list. */
  addFiles: (files: File[]) => void;
  /** Load a saved workflow into the workspace. */
  openWorkflow: (file: File) => void;
}

export const isWorkflowFile = (name: string) => /\.json$/i.test(name);

const MIME: Record<string, string> = {
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
};
const mimeFor = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';

/** Data files to the file list; of several workflows, the last one opened wins (a workspace has one pipeline). */
export function routeOpened(files: File[], handler: OpenedFilesHandler): void {
  const data = files.filter(f => !isWorkflowFile(f.name));
  const workflows = files.filter(f => isWorkflowFile(f.name));
  if (data.length) handler.addFiles(data);
  if (workflows.length) handler.openWorkflow(workflows[workflows.length - 1]);
}

let handler: OpenedFilesHandler | null = null;
let waiting: File[] = []; // opened before any workspace was ready

function deliver(files: File[]): void {
  if (!handler) {
    waiting.push(...files);
    return;
  }
  routeOpened(files, handler);
  toast('success', files.length === 1 ? `Opened ${files[0].name}` : `Opened ${files.length} files`);
}

/** The workspace on screen takes opened files; returns the function that stops it. */
export function registerOpenedFilesHandler(next: OpenedFilesHandler): () => void {
  handler = next;
  if (waiting.length) {
    const files = waiting;
    waiting = [];
    deliver(files);
  }
  return () => {
    if (handler === next) handler = null;
  };
}

/** Forget all state (tests). */
export function resetOpenedFiles(): void {
  handler = null;
  waiting = [];
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export interface OpenedFileEntry extends NativeFileMeta {
  isWorkflow: boolean;
}

/**
 * Drain every queued OS-opened or drag-dropped file:
 * - Data files stay zero-copy (`createNativeFileProxy`, 0 bytes copied into WebView RAM).
 * - Workflow snapshots (`.json`) are read via `read_opened_file` so the UI can parse them.
 */
export async function drainOpened(invoke: Invoke): Promise<void> {
  const entries = await invoke<OpenedFileEntry[]>('take_opened_files');
  const files: File[] = [];
  for (const entry of entries) {
    if (!entry.isWorkflow) {
      files.push(createNativeFileProxy(entry, mimeFor(entry.name)));
      continue;
    }
    try {
      const bytes = await invoke<ArrayBuffer>('read_opened_file', { path: entry.path });
      files.push(new File([bytes], entry.name, { type: mimeFor(entry.name), lastModified: entry.lastModified }));
    } catch (err) {
      toast('error', `Could not open ${entry.name}: ${String(err)}`);
    }
  }
  if (files.length) deliver(files);
}

/** Start receiving opened files (desktop app only); returns the function that stops listening. */
export async function startOpenedFiles(): Promise<() => void> {
  if (!isDesktopTauri()) return () => {};
  try {
    const [{ invoke }, { listen }] = await Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]);
    const drain = () => drainOpened(invoke).catch(err => console.error('Could not take opened files:', err));
    const stop = await listen('opened-paths', () => void drain());
    await drain(); // files the app was launched with
    return stop;
  } catch (err) {
    console.error('Opened files are unavailable:', err);
    return () => {};
  }
}
