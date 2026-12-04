import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CodeViewer } from './CodeViewer';
import { useCopy } from '../../hooks/useCopy';
import type { SQLDialect } from '../../services/api/databaseService';
import { dialectFileName, SQL_DIALECTS, sqlDialectsOf } from '../../services/sqlDialects';
import { saveFileInBackground } from '../../utils/saveFile';

interface Props {
  /** The SQL the run generated, in its own dialect. */
  sql: string;
  /** `result.sqlDialects`: the DDL in every dialect when Settings asks for "All"; otherwise null. */
  dialects: unknown;
  /** One line under the toolbar, e.g. "Consolidated schema of all tables". */
  note?: string;
}

/**
 * The SQL page: the schema in the dialect Settings chose, with Copy and Download. With Settings "All" the run
 * rendered every dialect, and a switcher in the ER notation switcher's style picks the one shown.
 */
export function SqlSchemaSection({ sql, dialects, note }: Props) {
  const all = sqlDialectsOf(dialects);
  const [dialect, setDialect] = useState<SQLDialect>(SQL_DIALECTS[0].id);
  const { copied, copy } = useCopy();

  // A new run starts over on the first dialect.
  const lastSql = useRef(sql);
  useEffect(() => {
    if (lastSql.current === sql) return;
    lastSql.current = sql;
    setDialect(SQL_DIALECTS[0].id);
  }, [sql]);

  const shown = all ? all[dialect] : sql;
  const fileName = all ? dialectFileName('schema.sql', dialect) : 'schema.sql';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {all ? (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="SQL dialect">
            {SQL_DIALECTS.map(d => (
              <Button
                key={d.id}
                size="sm"
                variant={dialect === d.id ? 'primary' : 'secondary'}
                aria-pressed={dialect === d.id}
                title={d.hint}
                onClick={() => setDialect(d.id)}
              >
                {d.label}
              </Button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-gray-600">{note}</span>
        )}
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => void copy(shown)}>
            {copied ? <Check className="text-teal-600" /> : <Copy />} {copied ? 'Copied' : 'Copy SQL'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            title={`Save as ${fileName}`}
            onClick={() => saveFileInBackground(fileName, shown, 'application/sql')}
          >
            <Download /> Download
          </Button>
        </div>
      </div>
      {all && note && <p className="text-xs text-gray-600">{note}</p>}
      <CodeViewer code={shown} language="sql" />
    </div>
  );
}
