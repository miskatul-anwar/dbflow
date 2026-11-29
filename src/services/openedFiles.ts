/**
 * Files opened from the operating system: "Open with DB2E", a double-click on an associated .csv/.xlsx/.xls, or a
 * file dropped on the app's icon. They go to the workspace on screen: data files to its file list (as if added in the
 * Files sidebar), a saved workflow (.json) is loaded as its pipeline.
 *
 * The native side queues the paths and only lets the UI read those (each once); the `opened-paths` event just says
 * "take them", so a path is never delivered twice. Desktop app only.
 */
import { isTauriMobile } from '../utils/platform';
import { baseName } from '../utils/saveFile';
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

/** Read every queued path into a File; a file that cannot be read is reported and skipped. */
export async function drainOpened(invoke: Invoke): Promise<void> {
  const paths = await invoke<string[]>('take_opened_paths');
  const files: File[] = [];
  for (const path of paths) {
    const name = baseName(path);
    try {
      const bytes = await invoke<ArrayBuffer>('read_opened_file', { path });
      files.push(new File([bytes], name, { type: mimeFor(name) }));
    } catch (err) {
      toast('error', `Could not open ${name}: ${String(err)}`);
    }
  }
  if (files.length) deliver(files);
}

/** Start receiving opened files (desktop app only); returns the function that stops listening. */
export async function startOpenedFiles(): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window) || isTauriMobile()) return () => {};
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
