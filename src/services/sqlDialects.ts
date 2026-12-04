/**
 * The SQL dialects the engine writes DDL in. A run renders the dialect chosen in Settings, or every dialect when
 * Settings says "All" (`result.sqlDialects`).
 */
import type { SQLDialect } from './api/databaseService';

export interface SqlDialectMeta {
  id: SQLDialect;
  label: string;
  /** Tooltip of the dialect's button on the SQL page. */
  hint: string;
}

export const SQL_DIALECTS: readonly SqlDialectMeta[] = [
  { id: 'postgresql', label: 'PostgreSQL', hint: 'Double-quoted names, BOOLEAN, JSONB, TIMESTAMP' },
  { id: 'mysql', label: 'MySQL / MariaDB', hint: 'Backtick names, InnoDB tables, utf8mb4' },
  { id: 'sqlite', label: 'SQLite', hint: 'TEXT / INTEGER / REAL types, PRAGMA foreign_keys' },
  { id: 'ansi', label: 'Standard SQL (ANSI)', hint: 'Double-quoted names, portable standard types' },
];

/** `result.sqlDialects` when it holds the DDL of every dialect, else null. */
export function sqlDialectsOf(v: unknown): Record<SQLDialect, string> | null {
  const d = v as Record<string, unknown> | null | undefined;
  return d && typeof d === 'object' && SQL_DIALECTS.every(x => typeof d[x.id] === 'string')
    ? (d as Record<SQLDialect, string>)
    : null;
}

/** `schema.sql` → `schema.postgresql.sql`. */
export function dialectFileName(base: string, dialect: SQLDialect): string {
  const stem = base.replace(/\.sql$/i, '');
  return `${stem}.${dialect}.sql`;
}
