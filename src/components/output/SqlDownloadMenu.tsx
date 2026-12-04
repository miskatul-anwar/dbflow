import { useState } from 'react';
import { Check, ChevronDown, Download, FileCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { SQLDialect } from '../../services/api/databaseService';
import { dialectFileName, isSqlSchema, renderSchemaSql, SQL_DIALECTS } from '../../services/sqlDialects';
import { saveFileInBackground } from '../../utils/saveFile';
import { toast } from '../../services/notify';

interface Props {
  /** The SQL shown on the page. */
  sql: string;
  /** `result.sqlSchema`; without it only the shown SQL can be downloaded. */
  schema: unknown;
  /** Base file name, e.g. `schema.sql`. */
  fileName?: string;
}

/** The SQL page's Download button: a menu of dialects, each rendered from the run's schema on demand. */
export function SqlDownloadMenu({ sql, schema, fileName = 'schema.sql' }: Props) {
  const [busy, setBusy] = useState(false);
  const save = (name: string, text: string) => saveFileInBackground(name, text, 'application/sql');

  if (!isSqlSchema(schema)) {
    return (
      <Button variant="primary" size="sm" onClick={() => save(fileName, sql)}>
        <Download /> Download .sql
      </Button>
    );
  }

  const download = async (dialect: SQLDialect) => {
    const name = dialectFileName(fileName, dialect);
    // The shown dialect is saved exactly as displayed; the others are rendered by the engine.
    if (dialect === schema.dialect) return save(name, sql);
    setBusy(true);
    try {
      save(name, await renderSchemaSql(schema, dialect));
    } catch (e) {
      toast('error', `Could not generate ${dialect} SQL: ${(e as Error)?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="primary" size="sm" loading={busy} title="Download the schema in a SQL dialect">
          {!busy && <Download aria-hidden />}
          <span>Download</span>
          <ChevronDown className="size-3.5 opacity-80" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>SQL dialect</DropdownMenuLabel>
        {SQL_DIALECTS.map(d => {
          const shown = d.id === schema.dialect;
          return (
            <DropdownMenuItem key={d.id} onSelect={() => void download(d.id)} className="items-start">
              {shown ? <Check className="mt-0.5" aria-hidden /> : <FileCode className="mt-0.5" aria-hidden />}
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">
                  {d.label}
                  {shown && <span className="ml-1.5 text-xs font-normal text-gray-500">shown above</span>}
                </span>
                <span className="text-xs text-gray-500">{d.hint}</span>
              </span>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <p className="px-2 py-1 text-[11px] leading-snug text-gray-500">
          Every dialect uses the same tables, keys and DDL options from Settings → SQL.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
