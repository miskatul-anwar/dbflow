import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CodeViewer } from './CodeViewer';
import { useCopy } from '../../hooks/useCopy';
import type { SQLDialect } from '../../services/api/databaseService';
import { dialectFileName, isSqlSchema, renderSchemaSql, SQL_DIALECTS } from '../../services/sqlDialects';
import { saveFileInBackground } from '../../utils/saveFile';
import { toast } from '../../services/notify';

interface Props {
  /** The SQL the run generated. */
  sql: string;
  /** `result.sqlSchema`; without it only the generated SQL is shown. */
  schema: unknown;
  /** One line under the dialect switcher, e.g. "Consolidated schema of all tables". */
  note?: string;
}

/**
 * The SQL page: a dialect switcher in the same row style as the ER notation switcher, the schema in the chosen
 * dialect, and Copy / Download of what is on screen. Dialects other than the run's own are rendered by the engine
 * from the run's schema and DDL options, once each.
 */
export function SqlSchemaSection({ sql, schema, note }: Props) {
  const multi = isSqlSchema(schema) ? schema : null;
  const runDialect = multi?.dialect ?? null;
  // null = the SQL exactly as the run generated it (also the legacy generator's output, which has no dialect).
  const [dialect, setDialect] = useState<SQLDialect | null>(runDialect);
  const [rendered, setRendered] = useState<Partial<Record<SQLDialect, string>>>({});
  const [loading, setLoading] = useState<SQLDialect | null>(null);
  const { copied, copy } = useCopy();

  // A new run starts over on its own dialect.
  const lastSql = useRef(sql);
  useEffect(() => {
    if (lastSql.current === sql) return;
    lastSql.current = sql;
    setDialect(runDialect);
    setRendered({});
  }, [sql, runDialect]);

  useEffect(() => {
    if (!multi || !dialect || dialect === runDialect || rendered[dialect] !== undefined) return;
    let live = true;
    setLoading(dialect);
    renderSchemaSql(multi, dialect)
      .then(text => live && setRendered(r => ({ ...r, [dialect]: text })))
      .catch(e => {
        if (!live) return;
        toast('error', `Could not generate ${dialect} SQL: ${(e as Error)?.message ?? e}`);
        setDialect(runDialect);
      })
      .finally(() => live && setLoading(null));
    // Storing the result re-runs this effect (and so does switching dialect mid-render): stop waiting either way.
    return () => {
      live = false;
      setLoading(null);
    };
  }, [dialect, multi, rendered, runDialect]);

  const shown = !dialect || dialect === runDialect ? sql : (rendered[dialect] ?? null);
  const meta = SQL_DIALECTS.find(d => d.id === dialect);
  const fileName = dialect ? dialectFileName('schema.sql', dialect) : 'schema.sql';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {multi ? (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="SQL dialect">
            {SQL_DIALECTS.map(d => (
              <Button
                key={d.id}
                size="sm"
                variant={dialect === d.id ? 'primary' : 'secondary'}
                aria-pressed={dialect === d.id}
                loading={loading === d.id}
                title={d.hint}
                onClick={() => setDialect(d.id)}
              >
                {d.label}
              </Button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={shown === null} onClick={() => shown !== null && void copy(shown)}>
            {copied ? <Check className="text-teal-600" /> : <Copy />} {copied ? 'Copied' : 'Copy SQL'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={shown === null}
            title={`Save as ${fileName}`}
            onClick={() => shown !== null && saveFileInBackground(fileName, shown, 'application/sql')}
          >
            <Download /> Download
          </Button>
        </div>
      </div>

      {(meta || note) && (
        <p className="flex items-center gap-1.5 text-xs text-gray-600">
          <Info className="size-3.5 shrink-0 text-gray-500" aria-hidden />
          {[note, meta?.hint, multi && 'same tables, keys and DDL options in every dialect'].filter(Boolean).join(' · ')}
        </p>
      )}

      <CodeViewer code={shown ?? ''} language="sql" />
    </div>
  );
}
