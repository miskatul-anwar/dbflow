// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('./notify', () => ({ toast }));

import { drainOpened, isWorkflowFile, registerOpenedFilesHandler, resetOpenedFiles, routeOpened, startOpenedFiles, type OpenedFileEntry } from './openedFiles';
import { getNativePath } from './nativeFiles';

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

/** A fake native side: queued entries, and the workflow files it may read. */
function fakeInvoke(queue: string[], disk: Record<string, string>) {
  return vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === 'take_opened_files') {
      return queue.splice(0).map((path): OpenedFileEntry => {
        const name = baseName(path);
        return {
          path,
          name,
          size: disk[path]?.length ?? 0,
          lastModified: 1700000000000,
          isWorkflow: isWorkflowFile(name),
        };
      });
    }
    if (cmd === 'read_opened_file') {
      const path = String(args?.path);
      if (!(path in disk)) throw 'only files opened from the system can be read';
      return bytes(disk[path]);
    }
    throw new Error(`unexpected ${cmd}`);
  }) as unknown as <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

const handler = () => ({ addFiles: vi.fn(), openWorkflow: vi.fn() });

describe('opened files', () => {
  beforeEach(() => resetOpenedFiles());
  afterEach(() => toast.mockReset());

  it('sends data files to the file list and a workflow to the pipeline', () => {
    const h = handler();
    const csv = new File(['a'], 'orders.csv');
    const xlsx = new File(['b'], 'Book.XLSX');
    const old = new File(['{}'], 'old.json');
    const flow = new File(['{}'], 'flow.JSON');
    routeOpened([csv, old, xlsx, flow], h);
    expect(h.addFiles).toHaveBeenCalledWith([csv, xlsx]);
    expect(h.openWorkflow).toHaveBeenCalledWith(flow); // the last workflow wins
    expect(isWorkflowFile('a.csv')).toBe(false);
  });

  it('creates zero-copy proxies for data files, reads workflow JSON once, and confirms in a toast', async () => {
    const h = handler();
    registerOpenedFilesHandler(h);
    const invoke = fakeInvoke(['C:\\Data\\orders.csv', '/home/me/flow.json'], {
      'C:\\Data\\orders.csv': 'id,name\n1,a\n',
      '/home/me/flow.json': '{"nodes":[]}',
    });
    await drainOpened(invoke);
    const [added] = h.addFiles.mock.calls[0] as [File[]];
    expect(added.map(f => [f.name, f.type, f.size])).toEqual([['orders.csv', 'text/csv', 12]]);
    expect(getNativePath(added[0])).toBe('C:\\Data\\orders.csv');
    // Data files are zero-copy: read_opened_file is only called for the .json workflow.
    expect((invoke as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(c => c[0] === 'read_opened_file')).toHaveLength(1);
    const wf = h.openWorkflow.mock.calls[0][0] as File;
    expect(wf.name).toBe('flow.json');
    expect(await wf.text()).toBe('{"nodes":[]}');
    expect(toast).toHaveBeenCalledWith('success', 'Opened 2 files');
    await drainOpened(invoke); // nothing left: nothing delivered twice
    expect(h.addFiles).toHaveBeenCalledTimes(1);
  });

  it('keeps files opened before any workspace is ready, and delivers them when one registers', async () => {
    await drainOpened(fakeInvoke(['/tmp/a.csv'], { '/tmp/a.csv': 'x' }));
    expect(toast).not.toHaveBeenCalled();
    const h = handler();
    registerOpenedFilesHandler(h);
    expect((h.addFiles.mock.calls[0][0] as File[])[0].name).toBe('a.csv');
    expect(toast).toHaveBeenCalledWith('success', 'Opened a.csv');
  });

  it('reports a workflow it may not read and still opens the other files', async () => {
    const h = handler();
    registerOpenedFilesHandler(h);
    await drainOpened(fakeInvoke(['/x/secret.json', '/x/ok.csv'], { '/x/ok.csv': 'x' }));
    expect(toast).toHaveBeenCalledWith('error', expect.stringContaining('Could not open secret.json'));
    expect((h.addFiles.mock.calls[0][0] as File[]).map(f => f.name)).toEqual(['ok.csv']);
  });

  it('stops delivering to a workspace that is no longer on screen', async () => {
    const first = handler();
    const stop = registerOpenedFilesHandler(first);
    stop();
    const second = handler();
    registerOpenedFilesHandler(second);
    await drainOpened(fakeInvoke(['/a.csv'], { '/a.csv': 'x' }));
    expect(first.addFiles).not.toHaveBeenCalled();
    expect(second.addFiles).toHaveBeenCalledTimes(1);
  });

  it('does nothing outside the desktop app', async () => {
    const stop = await startOpenedFiles();
    expect(typeof stop).toBe('function');
    stop();
  });
});
