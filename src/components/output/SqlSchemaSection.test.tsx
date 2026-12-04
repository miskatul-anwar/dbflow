// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import databaseService from '../../services/api/databaseService';
import { validPipeline } from '../../tests/validPipeline';
import { dialectFileName, SQL_DIALECTS } from '../../services/sqlDialects';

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
  const sqlFiles = r.outputFiles.filter((f: any) => f.type === 'sql');
  return { sql: sqlFiles[0].content as string, names: sqlFiles.map((f: any) => f.name), dialects: r.sqlDialects };
}

const codeText = () => screen.getByRole('region', { name: 'Code' }).textContent ?? '';

describe('SQL dialects', () => {
  it('one dialect: one file, no switcher, a plain download', async () => {
    const { sql, names, dialects } = await run({ sqlDialect: 'sqlite' });
    expect(names).toEqual(['database_schema.sql']);
    expect(dialects).toBeNull();
    render(<SqlSchemaSection sql={sql} dialects={dialects} />);
    expect(screen.queryByRole('group', { name: 'SQL dialect' })).toBeNull();
    expect(codeText()).toContain('-- Dialect: SQLITE');
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(saved[0]).toEqual({ name: 'schema.sql', text: sql });
  });

  it('All: every dialect is generated, and the switcher picks the one shown and saved', async () => {
    const { sql, names, dialects } = await run({ sqlDialect: 'postgresql', sqlAllDialects: true, sqlIncludeDropTable: true });
    expect(names).toEqual(SQL_DIALECTS.map(d => `database_schema.${d.id}.sql`));
    render(<SqlSchemaSection sql={sql} dialects={dialects} />);
    const group = screen.getByRole('group', { name: 'SQL dialect' });
    expect(group.querySelectorAll('button')).toHaveLength(SQL_DIALECTS.length);
    expect(screen.getByRole('button', { name: 'PostgreSQL' }).getAttribute('aria-pressed')).toBe('true');
    expect(codeText()).toContain('-- Dialect: POSTGRESQL');

    fireEvent.click(screen.getByRole('button', { name: 'MySQL / MariaDB' }));
    expect(codeText()).toContain('-- Dialect: MYSQL');
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(saved[0].name).toBe(dialectFileName('schema.sql', 'mysql'));
    expect(saved[0].text).toContain('DROP TABLE IF EXISTS `'); // the run's DDL options apply to every dialect
  });
});
