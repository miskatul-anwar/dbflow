/**
 * The SQL dialects a run's schema can be downloaded in. The engine returns the decomposed relations behind the
 * generated DDL (`result.sqlSchema`), so any dialect is rendered from the same schema and DDL options as the SQL shown.
 */
import { call } from './api/backend';
import type { SQLDialect } from './api/databaseService';

export interface SqlDialectMeta {
  id: SQLDialect;
  label: string;
  /** Short hint shown under the label in the download menu. */
  hint: string;
}

export const SQL_DIALECTS: readonly SqlDialectMeta[] = [
  { id: 'postgresql', label: 'PostgreSQL', hint: 'Double-quoted names, BOOLEAN, JSONB, TIMESTAMP' },
  { id: 'mysql', label: 'MySQL / MariaDB', hint: 'Backtick names, InnoDB tables, utf8mb4' },
  { id: 'sqlite', label: 'SQLite', hint: 'TEXT / INTEGER / REAL types, PRAGMA foreign_keys' },
  { id: 'ansi', label: 'Standard SQL (ANSI)', hint: 'Double-quoted names, portable standard types' },
];

/** `result.sqlSchema` as the engine writes it. */
export interface SqlSchema {
  /** Dialect of the SQL shown on the page; null when it came from the legacy generator. */
  dialect: SQLDialect | null;
  relations: unknown[];
  options: Record<string, unknown>;
}

export function isSqlSchema(v: unknown): v is SqlSchema {
  const s = v as SqlSchema | null | undefined;
  return Boolean(s && Array.isArray(s.relations) && s.relations.length > 0 && typeof s.options === 'object');
}

/** The schema's DDL in `dialect`, with the run's DDL options (DROP TABLE, FK indexes, comments). */
export function renderSchemaSql(schema: SqlSchema, dialect: SQLDialect): Promise<string> {
  return call<string>('ddl.generateDDLWithOptions', schema.relations, dialect, schema.options);
}

/** `schema.sql` → `schema.postgresql.sql`. */
export function dialectFileName(base: string, dialect: SQLDialect): string {
  const stem = base.replace(/\.sql$/i, '');
  return `${stem}.${dialect}.sql`;
}
