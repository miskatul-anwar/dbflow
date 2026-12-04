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
import { SqlDownloadMenu } from './SqlDownloadMenu';

afterEach(() => {
  cleanup();
  saved.length = 0;
});

const csv = ['order_id,customer,city,country,amount']
  .concat(Array.from({ length: 60 }, (_, i) => `${100 + i},Customer ${i % 6},City ${i % 3},Country ${i % 3},${i * 3}.50`))
  .join('\n');

async function run(options: Record<string, unknown>) {
  const file = new File([csv], 'orders.csv', { type: 'text/csv' });
  const ops = validPipeline(['3NF', 'SQL Generator']);
  const r = (await databaseService.processFiles([file], ops, undefined, options)) as any;
  expect(r.success, r.error).toBe(true);
  const sql: string = r.outputFiles.find((f: any) => f.name === 'database_schema.sql').content;
  return { sql, schema: r.sqlSchema as SqlSchema };
}

const withoutTimestamp = (s: string) => s.split('\n').filter(l => !l.startsWith('-- Generated:')).join('\n');

describe('SQL in several dialects', () => {
  it('renders the run schema in every dialect, matching the shown SQL for its own', async () => {
    const { sql, schema } = await run({ sqlDialect: 'postgresql', sqlIncludeDropTable: true });
    expect(schema.dialect).toBe('postgresql');
    expect(withoutTimestamp(await renderSchemaSql(schema, 'postgresql'))).toBe(withoutTimestamp(sql));
    const mysql = await renderSchemaSql(schema, 'mysql');
    expect(mysql).toContain('-- Dialect: MYSQL');
    expect(mysql).toContain('DROP TABLE IF EXISTS `'); // the run's DDL options carry over
    expect(await renderSchemaSql(schema, 'sqlite')).toContain('PRAGMA foreign_keys = OFF;');
    expect(dialectFileName('schema.sql', 'mysql')).toBe('schema.mysql.sql');
  });

  it('the Download menu lists every dialect and saves the chosen one', async () => {
    const { sql, schema } = await run({ sqlDialect: 'sqlite' });
    render(<SqlDownloadMenu sql={sql} schema={schema} />);
    const trigger = screen.getByRole('button', { name: /Download/ });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(SQL_DIALECTS.length);
    expect(screen.getByText('shown above').closest('[role="menuitem"]')?.textContent).toContain('SQLite');

    fireEvent.click(screen.getByRole('menuitem', { name: /SQLite/ }));
    expect(saved[0]).toEqual({ name: 'schema.sqlite.sql', text: sql }); // the shown dialect is saved exactly as shown

    fireEvent.pointerDown(screen.getByRole('button', { name: /Download/ }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: /PostgreSQL/ }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].name).toBe('schema.postgresql.sql');
    expect(saved[1].text).toContain('-- Dialect: POSTGRESQL');
  });

  it('without a schema it keeps the plain download of the shown SQL', () => {
    render(<SqlDownloadMenu sql="CREATE TABLE t (id INT);" schema={null} />);
    fireEvent.click(screen.getByRole('button', { name: /Download \.sql/ }));
    expect(saved[0]).toEqual({ name: 'schema.sql', text: 'CREATE TABLE t (id INT);' });
  });
});
