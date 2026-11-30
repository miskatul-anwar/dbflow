/**
 * Thin frontend logger forwarding to `tauri-plugin-log` inside Tauri (rotating disk logs + WebView console)
 * and standard `console.*` in browsers and tests.
 */
import { inTauri } from '../../utils/platform';

export interface LogEntry {
  timestamp: string;
  level: 'INFO' | 'SUCCESS' | 'ERROR' | 'WARN' | 'DEBUG';
  message: string;
  data?: unknown;
  category?: string;
}

type PluginLog = typeof import('@tauri-apps/plugin-log');
let pluginLogPromise: Promise<PluginLog | null> | null = null;

function getPluginLog(): Promise<PluginLog | null> {
  if (!inTauri()) return Promise.resolve(null);
  pluginLogPromise ??= import('@tauri-apps/plugin-log').catch(() => null);
  return pluginLogPromise;
}

export class Logger {
  private logs: LogEntry[] = [];
  private readonly maxLogs = 1000;

  info(message: string, data?: unknown, category?: string): void {
    this.emit('INFO', message, data, category);
  }

  success(message: string, data?: unknown, category?: string): void {
    this.emit('SUCCESS', message, data, category);
  }

  error(message: string, error?: unknown, category?: string): void {
    const data =
      error instanceof Error
        ? { name: error.name, message: error.message, stack: error.stack }
        : error;
    this.emit('ERROR', message, data, category);
  }

  warn(message: string, data?: unknown, category?: string): void {
    this.emit('WARN', message, data, category);
  }

  debug(message: string, data?: unknown, category?: string): void {
    this.emit('DEBUG', message, data, category);
  }

  getLogs(): LogEntry[] {
    return [...this.logs];
  }

  clear(): void {
    this.logs = [];
  }

  private emit(level: LogEntry['level'], message: string, data?: unknown, category?: string): void {
    const entry: LogEntry = { timestamp: new Date().toISOString(), level, message, data, category };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) this.logs = this.logs.slice(-this.maxLogs);

    const tag = category ? `[${category}] ` : '';
    const line = `[${entry.timestamp}] [${level}] ${tag}${message}`;
    const args = data === undefined ? [line] : [line, data];

    if (level === 'ERROR') console.error(...args);
    else if (level === 'WARN') console.warn(...args);
    else if (level === 'DEBUG') console.debug(...args);
    else console.log(...args);

    if (inTauri()) {
      const text = `${tag}${message}`;
      void getPluginLog().then(mod => {
        if (!mod) return;
        const fn =
          level === 'ERROR' ? mod.error : level === 'WARN' ? mod.warn : level === 'DEBUG' ? mod.debug : mod.info;
        void fn(text).catch(() => undefined);
      });
    }
  }
}
