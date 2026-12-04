// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import databaseService from '../../services/api/databaseService';
import { validPipeline } from '../../tests/validPipeline';
import { dialectFileName, renderSchemaSql, SQL_DIALECTS, type SqlSchema } from '../../services/sqlDialects';

const saved = vi.hoisted(() => [] as Array<{ name: string; text: string }>);
vi.mock('../../utils/saveFile', () => ({
  saveFileInBackground: (name: string, text: string) => saved.push({ name, text }),
}));
import { SqlSchemaSection } from './SqlSchemaSection';

afterEach(() => {
  cleanup();
  saved.length = 0;
});

const csv = ['order_id,customer,city,country,amount']
  .concat(Array.from({ length: 60 }, (_, i) => `${100 + i},Customer ${i % 6},City ${i % 3},Country ${i % 3},${i * 3}.50`))
  .join('\n');

async function run(options: Record<string, unknown>) {
  const file = new File([csv], 'orders.csv', { type: 'text/csv' });
  const r = (await databaseService.processFiles([file], validPipeline(['3NF', 'SQL Generator']), undefined, options)) as any;
  expect(r.success, r.error).toBe(true);
  const sql: string = r.outputFiles.find((f: any) => f.name === 'database_schema.sql').content;
  return { sql, schema: r.sqlSchema as SqlSchema };
}

const withoutTimestamp = (s: string) => s.split('\n').filter(l => !l.startsWith('-- Generated:')).join('\n');
const codeText = () => (screen.getByRole('region', { name: 'Code' }).textContent ?? '');

describe('SQL in several dialects', () => {
  it('renders the run schema in every dialect, matching the generated SQL for its own', async () => {
    const { sql, schema } = await run({ sqlDialect: 'postgresql', sqlIncludeDropTable: true });
    expect(schema.dialect).toBe('postgresql');
    expect(withoutTimestamp(await renderSchemaSql(schema, 'postgresql'))).toBe(withoutTimestamp(sql));
    const mysql = await renderSchemaSql(schema, 'mysql');
    expect(mysql).toContain('-- Dialect: MYSQL');
    expect(mysql).toContain('DROP TABLE IF EXISTS `'); // the run's DDL options carry over
    expect(await renderSchemaSql(schema, 'sqlite')).toContain('PRAGMA foreign_keys = OFF;');
    expect(dialectFileName('schema.sql', 'mysql')).toBe('schema.mysql.sql');
  });

  it('switching dialect shows that code, and Download saves what is on screen', async () => {
    const { sql, schema } = await run({ sqlDialect: 'sqlite' });
    render(<SqlSchemaSection sql={sql} schema={schema} />);
    const group = screen.getByRole('group', { name: 'SQL dialect' });
    expect(group.querySelectorAll('button')).toHaveLength(SQL_DIALECTS.length);
    expect(screen.getByRole('button', { name: 'SQLite' }).getAttribute('aria-pressed')).toBe('true');
    expect(codeText()).toContain('-- Dialect: SQLITE');

    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(saved[0]).toEqual({ name: 'schema.sqlite.sql', text: sql }); // the run's own dialect, exactly as generated

    fireEvent.click(screen.getByRole('button', { name: 'MySQL / MariaDB' }));
    await waitFor(() => expect(codeText()).toContain('-- Dialect: MYSQL'));
    expect(codeText()).toContain('`');
    expect(screen.getByRole('button', { name: 'MySQL / MariaDB' }).getAttribute('aria-busy')).toBeNull(); // spinner cleared
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(saved[1].name).toBe('schema.mysql.sql');
    expect(saved[1].text).toContain('ENGINE=InnoDB');
  });

  it('without a schema it shows the generated SQL and a plain download', () => {
    render(<SqlSchemaSection sql="CREATE TABLE t (id INT);" schema={null} />);
    expect(screen.queryByRole('group', { name: 'SQL dialect' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(saved[0]).toEqual({ name: 'schema.sql', text: 'CREATE TABLE t (id INT);' });
  });
});
