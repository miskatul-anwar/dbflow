import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, AlertCircle, ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCopy } from '../../hooks/useCopy';
import { saveFileInBackground } from '../../utils/saveFile';
import { buildChenDot, attributeCount } from '../../services/erd/chenErd';
import { buildBarkerDot, buildCrowDot, buildUmlDot, type BoxRelation } from '../../services/erd/boxNotations';
import { renderDot } from '../../services/erd/renderDot';
import { sanitizeSvg } from '../../services/erd/sanitizeSvg';
import { DiagramSkeleton } from './OutputSkeleton';

type Notation = 'chen' | 'crow' | 'barker' | 'uml';

const LABELS: Record<Notation, string> = { chen: 'Chen', crow: "Crow's foot", barker: 'Barker', uml: 'UML' };
/** What each notation's symbols mean, after the textbook it follows. */
const LEGEND: Record<Notation, string[]> = {
  chen: [
    'Elmasri & Navathe',
    'rectangle: entity (double: weak) · diamond: relationship (double: identifying)',
    'oval: attribute, key underlined (dashed: partial key)',
    '1 / N / M: cardinality ratio · double line: total participation',
  ],
  crow: [
    'Information Engineering',
    '|| exactly one · o| zero or one · |< one or many · o< zero or many',
    'solid line: identifying · dashed: non-identifying',
  ],
  barker: [
    'Barker (Oracle CASE)',
    '# unique identifier · * mandatory · o optional',
    'solid half: must · dashed half: may · crow\'s foot: many · bar: part of the identifier',
  ],
  uml: [
    'UML class diagram (Connolly & Begg)',
    'name : type {PK} {FK}',
    'multiplicity at each end: 1..1, 0..1, 0..*, 1..* · dashed line: association class',
  ],
};

interface Props {
  relations: BoxRelation[];
}

const save = (blob: Blob, name: string) => saveFileInBackground(name, blob);

export function ErdSection({ relations }: Props) {
  const [notation, setNotation] = useState<Notation>('chen');
  // Large schemas open as the compact entity / relationship overview; the checkbox brings the attributes back.
  const [showAttributes, setShowAttributes] = useState(() => relations.length <= 12 && attributeCount(relations) <= 80);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(1);
  const { copied, copy } = useCopy();
  const clampZoom = (z: number) => Math.min(6, Math.max(0.5, Math.round(z * 100) / 100));

  const safeSvg = useMemo(() => sanitizeSvg(svg), [svg]);

  // Graphviz reports the natural size in points; small diagrams should not be stretched to the panel width.
  const naturalPx = useMemo(() => {
    const m = /<svg[^>]*\swidth="([\d.]+)pt"/.exec(safeSvg);
    return m ? Math.round((Number(m[1]) * 4) / 3) : null;
  }, [safeSvg]);

  // The engine writes the diagram's DOT source (crates/db2e-core/src/erd_dot.rs).
  const [dot, setDot] = useState('');
  useEffect(() => {
    let cancelled = false;
    const build =
      notation === 'barker'
        ? buildBarkerDot(relations, { attributes: showAttributes })
        : notation === 'crow'
          ? buildCrowDot(relations, { attributes: showAttributes })
          : notation === 'uml'
            ? buildUmlDot(relations, { attributes: showAttributes })
            : buildChenDot(relations, { attributes: showAttributes, tree: relations.length > 10 });
    setDot('');
    build.then(
      d => !cancelled && setDot(d),
      e => !cancelled && setError((e as Error)?.message ?? 'Could not build the diagram'),
    );
    return () => {
      cancelled = true;
    };
  }, [relations, showAttributes, notation]);
  // Boxes lay out best top-down; Chen's many small shapes spread better with a force layout.
  const engine = notation === 'chen' && relations.length <= 10 ? 'neato' : 'dot';

  useEffect(() => {
    if (!dot) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    renderDot(dot, engine)
      .then(out => {
        if (!cancelled) setSvg(out);
      })
      .catch(e => {
        if (!cancelled) setError((e as Error)?.message ?? 'Could not draw the diagram');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dot, engine]);


  const tab = (id: Notation) => (
    <Button key={id} size="sm" variant={notation === id ? 'primary' : 'secondary'} onClick={() => setNotation(id)} aria-pressed={notation === id}>
      {LABELS[id]}
    </Button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2" role="group" aria-label="ER notation">
          {(['chen', 'crow', 'barker', 'uml'] as const).map(tab)}
        </div>
        {(
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-gray-200 bg-white" role="group" aria-label="Zoom">
              <Button size="sm" variant="ghost" onClick={() => setZoom(z => clampZoom(z / 1.25))} aria-label="Zoom out" title="Zoom out"><ZoomOut /></Button>
              <button type="button" onClick={() => setZoom(1)} title="Fit to width" className="w-12 text-center text-xs tabular-nums text-gray-600 hover:text-gray-900">{Math.round(zoom * 100)}%</button>
              <Button size="sm" variant="ghost" onClick={() => setZoom(z => clampZoom(z * 1.25))} aria-label="Zoom in" title="Zoom in"><ZoomIn /></Button>
              <Button size="sm" variant="ghost" onClick={() => setZoom(1)} aria-label="Fit to width" title="Fit to width"><Maximize2 /></Button>
            </div>
            <label className="mr-2 flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={showAttributes} onChange={e => setShowAttributes(e.target.checked)} />
              Show attributes
            </label>
            <Button size="sm" onClick={() => void copy(dot)}>
              {copied ? <Check className="text-teal-600" /> : <Copy />} {copied ? 'Copied' : 'Copy DOT'}
            </Button>
            <Button size="sm" onClick={() => save(new Blob([dot], { type: 'text/vnd.graphviz' }), `erd_${notation}.dot`)}>
              <Download /> DOT
            </Button>
            <Button variant="primary" size="sm" disabled={!safeSvg} onClick={() => save(new Blob([safeSvg], { type: 'image/svg+xml' }), `erd_${notation}.svg`)}>
              <Download /> SVG
            </Button>
          </div>
        )}
      </div>

      {(
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          {error ? (
            <div className="flex items-center gap-2 p-6 text-sm text-red-700">
              <AlertCircle className="size-4" aria-hidden /> {error}
            </div>
          ) : loading && !safeSvg ? (
            <DiagramSkeleton />
          ) : (
            // Graphviz/Mermaid escape untrusted text; DOMPurify enforces SVG defense-in-depth.
            <div
              className="nf-diagram nf-fade-in max-h-[640px] min-h-[360px] overflow-auto p-4" role="region" aria-label="Diagram" tabIndex={0}
              onWheel={e => {
                if (e.ctrlKey || e.metaKey) setZoom(z => clampZoom(e.deltaY < 0 ? z * 1.1 : z / 1.1));
              }}
            >
              <div style={{ width: naturalPx ? `min(${zoom * 100}%, ${Math.round(naturalPx * zoom)}px)` : `${zoom * 100}%` }} className="mx-auto transition-[width] duration-150 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: safeSvg }} />
            </div>
          )}
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-gray-100 bg-gray-50 px-4 py-2 text-xs text-gray-600">
            {LEGEND[notation].map((l, i) => (i === 0 ? <strong key={l} className="font-medium text-gray-700">{l}</strong> : <span key={l}>{l}</span>))}
            <span>Ctrl + scroll to zoom</span>
          </div>
        </div>
      )}
    </div>
  );
}
