import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertCircle,
  ArrowDownUp,
  ArrowLeftRight,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Download,
  FileCode,
  FileImage,
  FileJson,
  Globe,
  Info,
  ListTree,
  Map as MapIcon,
  Maximize2,
  Printer,
  RotateCcw,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button, IconButton } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useTheme } from '../../theme/theme';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useCopy } from '../../hooks/useCopy';
import { saveFileInBackground } from '../../utils/saveFile';
import { attributeCount, buildChenDot } from '../../services/erd/chenErd';
import { buildBarkerDot, buildCrowDot, buildUmlDot, type BoxRelation } from '../../services/erd/boxNotations';
import {
  buildErdModel,
  type ErdDirection,
  type ErdEntity,
  type ErdModel,
  type ErdNotation,
  type ErdRelationship,
} from '../../services/erd/erdModel';
import { applyPositionsToLayout, buildErdLayout, type ErdLayoutGraph } from '../../services/erd/erdLayout';
import {
  exportErdDbml,
  exportErdHtml,
  exportErdJson,
  exportErdMermaid,
  exportErdPng,
  exportErdSql,
  exportErdSvg,
  type ErdThemeMode,
} from '../../services/erd/erdExport';
import { ERD_NODE_TYPES, type ErdNodeData } from './erd/ErdNodes';
import { ERD_EDGE_TYPES, type ErdEdgeData } from './erd/ErdEdges';
import { ErdInspector } from './erd/ErdInspector';
import { DiagramSkeleton } from './OutputSkeleton';

const LABELS: Record<ErdNotation, string> = {
  crow: "Crow's foot",
  chen: 'Chen',
  barker: 'Barker',
  uml: 'UML',
};

const LEGEND: Record<ErdNotation, string[]> = {
  crow: [
    'Information Engineering',
    '|| exactly one · o| zero or one · |< one or many · o< zero or many',
    'solid: identifying · dashed: non-identifying',
  ],
  chen: [
    'Elmasri & Navathe',
    'rectangle: entity (double: weak) · diamond: relationship (double: identifying)',
    'oval: attribute (underlined: key, dashed: partial) · double line: total participation',
  ],
  barker: [
    'Barker (Oracle CASE)',
    '# unique identifier · * mandatory · o optional',
    'solid half: must · dashed half: may · crow’s foot: many · bar: part of UID',
  ],
  uml: [
    'UML Class Diagram (Connolly & Begg)',
    'name : type {PK} {FK}',
    'multiplicities: 1..1, 0..1, 0..*, 1..* · dashed line: association class',
  ],
};

interface Props {
  relations: BoxRelation[];
}

const save = (blob: Blob, name: string) => saveFileInBackground(name, blob);

function layoutToFlow(
  layout: ErdLayoutGraph,
  highlightedNodes: Set<string> | null,
  highlightedEdges: Set<string> | null,
): { nodes: Node<ErdNodeData>[]; edges: Edge<ErdEdgeData>[] } {
  const hasFocus = Boolean(highlightedNodes && highlightedNodes.size > 0);
  const nodes: Node<ErdNodeData>[] = layout.nodes.map(n => {
    const type =
      n.kind === 'diamond'
        ? 'erdDiamond'
        : n.kind === 'attribute'
          ? 'erdAttribute'
          : n.kind === 'junction-dot'
            ? 'erdJunctionDot'
            : 'erdEntity';
    const isHit = highlightedNodes ? highlightedNodes.has(n.id) : false;
    return {
      id: n.id,
      type,
      position: { x: n.x, y: n.y },
      draggable: true,
      selectable: n.kind === 'entity' || n.kind === 'diamond',
      data: {
        kind: n.kind,
        notation: layout.notation,
        showAttributes: layout.showAttributes,
        label: n.label,
        width: n.width,
        height: n.height,
        entity: n.entity,
        relationship: n.relationship,
        junction: n.junction,
        attribute: n.attribute,
        isIdentifying: n.isIdentifying,
        ownAttributesOnly: n.ownAttributesOnly,
        highlighted: isHit,
        dimmed: hasFocus && !isHit,
      },
    };
  });

  const edges: Edge<ErdEdgeData>[] = layout.edges.map(e => {
    const isHit = highlightedEdges ? highlightedEdges.has(e.id) : false;
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'erdEdge',
      selectable: e.kind !== 'chen-attr',
      data: {
        layoutEdge: e,
        highlighted: isHit,
        dimmed: hasFocus && !isHit,
      },
    };
  });

  return { nodes, edges };
}

function ErdCanvasInner({ relations }: Props) {
  const { theme } = useTheme();
  const { settings } = useAppSettings();
  const { fitView, zoomIn, zoomOut, setCenter } = useReactFlow();
  const { copied, copy } = useCopy();

  const [notation, setNotation] = useState<ErdNotation>(() => settings.erdNotation);
  const [direction, setDirection] = useState<ErdDirection>(() => settings.erdDirection);
  const [showAttributes, setShowAttributes] = useState<boolean>(() => {
    if (settings.erdShowAttributes === 'always') return true;
    if (settings.erdShowAttributes === 'never') return false;
    return relations.length <= 12 && attributeCount(relations) <= 80;
  });
  const [showMinimap, setShowMinimap] = useState<boolean>(() => settings.showMinimap);
  const [searchQuery, setSearchQuery] = useState('');
  const [model, setModel] = useState<ErdModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [selectedRelId, setSelectedRelId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<ErdNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge<ErdEdgeData>>([]);
  const liveNodesRef = useRef<Node<ErdNodeData>[]>([]);
  liveNodesRef.current = nodes;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setSelectedEntityId(null);
    setSelectedRelId(null);
    buildErdModel(relations)
      .then(m => {
        if (!cancelled) setModel(m);
      })
      .catch(e => {
        if (!cancelled) setError((e as Error)?.message ?? 'Could not build the ER diagram model');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [relations]);

  const baseLayout = useMemo<ErdLayoutGraph | null>(() => {
    if (!model) return null;
    return buildErdLayout(model, notation, showAttributes, direction);
  }, [model, notation, showAttributes, direction]);

  // Reset React Flow graph whenever model, notation, direction, attributes, or reset button changes.
  useEffect(() => {
    if (!baseLayout) return;
    const { nodes: n, edges: e } = layoutToFlow(baseLayout, null, null);
    setNodes(n);
    setEdges(e);
    const id = requestAnimationFrame(() => {
      try {
        void fitView({ padding: 0.14, maxZoom: 1.15, duration: 160 });
      } catch {
        /* ignore in jsdom */
      }
    });
    return () => cancelAnimationFrame(id);
  }, [baseLayout, layoutVersion, setNodes, setEdges, fitView]);

  // Compute focus/highlight set from hover, selection, or search query.
  const { focusNodes, focusEdges } = useMemo(() => {
    if (!baseLayout) return { focusNodes: null, focusEdges: null };
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const matched = new Set<string>();
      for (const n of baseLayout.nodes) {
        const hitEntity =
          n.entity &&
          (n.entity.displayName.toLowerCase().includes(q) ||
            n.entity.attributes.some(a => a.name.toLowerCase().includes(q)));
        if (hitEntity || n.label.toLowerCase().includes(q)) {
          matched.add(n.id);
          if (n.ownerId) matched.add(n.ownerId);
        }
      }
      if (matched.size > 0) {
        const matchedEdges = new Set<string>();
        for (const e of baseLayout.edges) {
          if (matched.has(e.source) && matched.has(e.target)) matchedEdges.add(e.id);
        }
        return { focusNodes: matched, focusEdges: matchedEdges };
      }
    }

    const activeId = hoveredNodeId ?? selectedEntityId;
    if (!activeId && !selectedRelId) return { focusNodes: null, focusEdges: null };

    const ns = new Set<string>();
    const es = new Set<string>();
    if (selectedRelId) {
      for (const e of baseLayout.edges) {
        if (e.relationship?.id === selectedRelId || e.id === selectedRelId) {
          es.add(e.id);
          ns.add(e.source);
          ns.add(e.target);
        }
      }
    }
    if (activeId) {
      ns.add(activeId);
      for (const e of baseLayout.edges) {
        if (e.source === activeId || e.target === activeId) {
          es.add(e.id);
          ns.add(e.source);
          ns.add(e.target);
        }
      }
      // In Chen notation, if hovering/selecting an entity, also include its diamond's peer entity.
      if (notation === 'chen') {
        for (const e of baseLayout.edges) {
          if (ns.has(e.source) && e.kind === 'chen-rel') {
            es.add(e.id);
            ns.add(e.target);
          }
          if (ns.has(e.target) && e.kind === 'chen-rel') {
            es.add(e.id);
            ns.add(e.source);
          }
        }
      }
    }
    return { focusNodes: ns.size > 0 ? ns : null, focusEdges: es.size > 0 ? es : null };
  }, [baseLayout, hoveredNodeId, selectedEntityId, selectedRelId, searchQuery, notation]);

  // Apply highlight/dimmed state onto live React Flow nodes/edges without losing user drag positions.
  useEffect(() => {
    const hasFocus = Boolean(focusNodes && focusNodes.size > 0);
    setNodes(prev =>
      prev.map(n => {
        const highlighted = focusNodes ? focusNodes.has(n.id) : false;
        const dimmed = hasFocus && !highlighted;
        if (n.data.highlighted === highlighted && n.data.dimmed === dimmed) return n;
        return { ...n, data: { ...n.data, highlighted, dimmed } };
      }),
    );
    setEdges(prev =>
      prev.map(e => {
        const highlighted = focusEdges ? focusEdges.has(e.id) : false;
        const dimmed = hasFocus && !highlighted;
        if (e.data?.highlighted === highlighted && e.data?.dimmed === dimmed) return e;
        return { ...e, data: { ...e.data!, highlighted, dimmed } };
      }),
    );
  }, [focusNodes, focusEdges, setNodes, setEdges]);

  const currentExportLayout = useCallback((): ErdLayoutGraph | null => {
    if (!baseLayout) return null;
    const pos = new Map(liveNodesRef.current.map(n => [n.id, n.position]));
    return applyPositionsToLayout(baseLayout, pos);
  }, [baseLayout]);

  const resolvedSvgTheme = useCallback(
    (override?: ErdThemeMode): ErdThemeMode => {
      if (override) return override;
      if (settings.erdExportTheme === 'match') return theme;
      return settings.erdExportTheme;
    },
    [settings.erdExportTheme, theme],
  );

  const handleDownloadSvg = useCallback(
    (modeOverride?: ErdThemeMode) => {
      const layout = currentExportLayout();
      if (!layout || !model) return;
      const mode = resolvedSvgTheme(modeOverride);
      const svg = exportErdSvg(layout, model, mode);
      const suffix = mode === 'print' ? '_print' : mode === 'dark' ? '_dark' : '';
      save(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `erd_${notation}${suffix}.svg`);
    },
    [currentExportLayout, model, notation, resolvedSvgTheme],
  );

  const handleDownloadPng = useCallback(async () => {
    const layout = currentExportLayout();
    if (!layout || !model) return;
    setExporting(true);
    try {
      const mode = resolvedSvgTheme();
      const svg = exportErdSvg(layout, model, mode);
      const blob = await exportErdPng(svg, settings.erdPngScale);
      save(blob, `erd_${notation}_${settings.erdPngScale}x.png`);
    } catch (e) {
      setError((e as Error)?.message ?? 'PNG export failed');
    } finally {
      setExporting(false);
    }
  }, [currentExportLayout, model, notation, resolvedSvgTheme, settings.erdPngScale]);

  const handleDownloadHtml = useCallback(() => {
    const layout = currentExportLayout();
    if (!layout || !model) return;
    const lightSvg = exportErdSvg(layout, model, 'light');
    const darkSvg = exportErdSvg(layout, model, 'dark');
    const html = exportErdHtml(lightSvg, darkSvg, model, notation, theme);
    save(new Blob([html], { type: 'text/html;charset=utf-8' }), `erd_${notation}_interactive.html`);
  }, [currentExportLayout, model, notation, theme]);

  const handleDownloadMermaid = useCallback(() => {
    if (!model) return;
    save(new Blob([exportErdMermaid(model)], { type: 'text/plain;charset=utf-8' }), `erd_${notation}.mmd`);
  }, [model, notation]);

  const handleDownloadDbml = useCallback(() => {
    if (!model) return;
    save(new Blob([exportErdDbml(model)], { type: 'text/plain;charset=utf-8' }), `schema.dbml`);
  }, [model]);

  const handleDownloadJson = useCallback(() => {
    const layout = currentExportLayout();
    if (!layout || !model) return;
    save(new Blob([exportErdJson(model, layout)], { type: 'application/json;charset=utf-8' }), `erd_${notation}.json`);
  }, [currentExportLayout, model, notation]);

  const handleDownloadSql = useCallback(() => {
    if (!model) return;
    save(
      new Blob(
        [
          exportErdSql(model, {
            sqlDialect: settings.sqlDialect,
            sqlIncludeDropTable: settings.sqlIncludeDropTable,
            sqlIncludeFkIndexes: settings.sqlIncludeFkIndexes,
            sqlIncludeComments: settings.sqlIncludeComments,
          }),
        ],
        { type: 'text/sql;charset=utf-8' },
      ),
      `erd_schema_${settings.sqlDialect}.sql`,
    );
  }, [model, settings.sqlDialect, settings.sqlIncludeComments, settings.sqlIncludeDropTable, settings.sqlIncludeFkIndexes]);

  const handleDownloadDot = useCallback(async () => {
    setExporting(true);
    try {
      const dot =
        notation === 'barker'
          ? await buildBarkerDot(relations, { attributes: showAttributes })
          : notation === 'crow'
            ? await buildCrowDot(relations, { attributes: showAttributes })
            : notation === 'uml'
              ? await buildUmlDot(relations, { attributes: showAttributes })
              : await buildChenDot(relations, { attributes: showAttributes, tree: relations.length > 10 });
      save(new Blob([dot], { type: 'text/vnd.graphviz;charset=utf-8' }), `erd_${notation}.dot`);
    } catch (e) {
      setError((e as Error)?.message ?? 'Could not export DOT source');
    } finally {
      setExporting(false);
    }
  }, [notation, relations, showAttributes]);

  const handleCopySvg = useCallback(() => {
    const layout = currentExportLayout();
    if (!layout || !model) return;
    void copy(exportErdSvg(layout, model, resolvedSvgTheme()));
  }, [copy, currentExportLayout, model, resolvedSvgTheme]);

  const handleCopyMermaid = useCallback(() => {
    if (!model) return;
    void copy(exportErdMermaid(model));
  }, [copy, model]);

  const handleCopyDbml = useCallback(() => {
    if (!model) return;
    void copy(exportErdDbml(model));
  }, [copy, model]);

  const focusEntity = useCallback(
    (entityId: string) => {
      setSelectedEntityId(entityId);
      setSelectedRelId(null);
      const node = liveNodesRef.current.find(n => n.id === entityId);
      if (node) {
        try {
          void setCenter(
            node.position.x + (node.data.width ?? 180) / 2,
            node.position.y + (node.data.height ?? 80) / 2,
            { zoom: 1.0, duration: 250 },
          );
        } catch {
          /* ignore in jsdom */
        }
      }
    },
    [setCenter],
  );

  const selectedEntity: ErdEntity | null = useMemo(
    () => (model && selectedEntityId ? model.entities.find(e => e.id === selectedEntityId) ?? null : null),
    [model, selectedEntityId],
  );

  const selectedRelationship: ErdRelationship | null = useMemo(
    () => (model && selectedRelId ? model.relationships.find(r => r.id === selectedRelId) ?? null : null),
    [model, selectedRelId],
  );

  const canExport = Boolean(model && baseLayout && !loading);

  return (
    <div className="space-y-3">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Notation Switcher */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="ER notation">
          {(['crow', 'chen', 'barker', 'uml'] as const).map(id => (
            <Button
              key={id}
              size="sm"
              variant={notation === id ? 'primary' : 'secondary'}
              onClick={() => setNotation(id)}
              aria-pressed={notation === id}
            >
              {LABELS[id]}
            </Button>
          ))}
        </div>

        {/* Interactive Controls + Unified Download Menu */}
        <div className="flex flex-wrap items-center gap-2">
          {model && model.entities.length > 1 && (
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 size-3.5 text-gray-500" aria-hidden />
              <Input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Filter entities…"
                aria-label="Filter entities or attributes"
                className="w-40 pl-8"
              />
            </div>
          )}

          <div className="flex items-center gap-1" role="group" aria-label="Diagram view controls">
            <IconButton
              label={direction === 'TB' ? 'Switch to left-to-right layout' : 'Switch to top-to-bottom layout'}
              size="icon-sm"
              variant="secondary"
              icon={direction === 'TB' ? <ArrowDownUp /> : <ArrowLeftRight />}
              onClick={() => setDirection(d => (d === 'TB' ? 'LR' : 'TB'))}
            />
            <IconButton
              label="Zoom out"
              size="icon-sm"
              variant="secondary"
              icon={<ZoomOut />}
              onClick={() => void zoomOut({ duration: 150 })}
            />
            <IconButton
              label="Zoom in"
              size="icon-sm"
              variant="secondary"
              icon={<ZoomIn />}
              onClick={() => void zoomIn({ duration: 150 })}
            />
            <IconButton
              label="Fit diagram to view"
              size="icon-sm"
              variant="secondary"
              icon={<Maximize2 />}
              onClick={() => void fitView({ padding: 0.14, maxZoom: 1.15, duration: 180 })}
            />
            <IconButton
              label="Reset diagram layout"
              size="icon-sm"
              variant="secondary"
              icon={<RotateCcw />}
              onClick={() => setLayoutVersion(v => v + 1)}
            />
            <IconButton
              label={showMinimap ? 'Hide minimap' : 'Show minimap'}
              size="icon-sm"
              variant="secondary"
              icon={<MapIcon className={showMinimap ? 'text-teal-700' : undefined} />}
              aria-pressed={showMinimap}
              onClick={() => setShowMinimap(m => !m)}
            />
          </div>

          {/* A toggle button like the minimap switch: pressed shows a tinted icon and fill. */}
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={showAttributes}
            title={showAttributes ? 'Hide attributes (entity overview)' : 'Show attributes'}
            onClick={() => setShowAttributes(v => !v)}
            className={showAttributes ? 'bg-gray-100' : undefined}
          >
            <ListTree className={showAttributes ? 'text-teal-700' : 'text-gray-500'} aria-hidden />
            Attributes
          </Button>

          {/* Unified Download Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="primary"
                size="sm"
                disabled={!canExport}
                loading={exporting}
                title={!canExport ? 'Diagram is still loading' : 'Download or copy ER diagram'}
              >
                <Download aria-hidden />
                <span>Download</span>
                <ChevronDown className="size-3.5 opacity-80" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel>Image & Interactive</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => handleDownloadSvg()}>
                <FileImage aria-hidden />
                <span>
                  SVG (
                  {settings.erdExportTheme === 'match'
                    ? `${theme === 'dark' ? 'Dark' : 'Light'} UI theme`
                    : `${settings.erdExportTheme} default`}
                  )
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleDownloadSvg('print')}>
                <Printer aria-hidden />
                <span>SVG (Print / Paper B&W)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleDownloadPng()}>
                <FileImage aria-hidden />
                <span>PNG Image ({settings.erdPngScale}× High-DPI)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleDownloadHtml}>
                <Globe aria-hidden />
                <span>Interactive HTML Viewer</span>
              </DropdownMenuItem>

              <DropdownMenuSeparator />
              <DropdownMenuLabel>Source Formats</DropdownMenuLabel>
              <DropdownMenuItem onSelect={handleDownloadMermaid}>
                <Code2 aria-hidden />
                <span>Mermaid Source (.mmd)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleDownloadDbml}>
                <Database aria-hidden />
                <span>DBML Source (.dbml)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleDownloadJson}>
                <FileJson aria-hidden />
                <span>Schema & Layout (.json)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleDownloadSql}>
                <FileCode aria-hidden />
                <span>SQL DDL (.sql)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleDownloadDot()}>
                <FileCode aria-hidden />
                <span>Graphviz DOT (.dot)</span>
              </DropdownMenuItem>

              <DropdownMenuSeparator />
              <DropdownMenuLabel>Clipboard</DropdownMenuLabel>
              <DropdownMenuItem onSelect={handleCopySvg}>
                {copied ? <Check className="text-teal-700" aria-hidden /> : <Copy aria-hidden />}
                <span>Copy SVG</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleCopyMermaid}>
                <Copy aria-hidden />
                <span>Copy Mermaid</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleCopyDbml}>
                <Copy aria-hidden />
                <span>Copy DBML</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Standalone / Nothing-to-connect notice */}
      {model && !loading && model.isStandalone && model.entities.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-xs text-gray-700"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-teal-700" aria-hidden />
          <div>
            <span className="font-medium text-gray-900">Standalone schema — nothing to connect.</span>{' '}
            {model.entities.length === 1
              ? 'This table has no foreign-key relationships to other tables, so it is displayed on its own.'
              : `No foreign-key relationships were detected across these ${model.entities.length} tables, so each entity is arranged independently.`}
          </div>
        </div>
      )}

      {/* Main Interactive Diagram Card */}
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        {error ? (
          <div className="flex items-center gap-2 p-6 text-sm text-red-700">
            <AlertCircle className="size-4 shrink-0" aria-hidden /> {error}
          </div>
        ) : loading || !model ? (
          <DiagramSkeleton />
        ) : model.entities.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-12 text-center text-sm text-gray-600">
            <Info className="size-5 text-gray-500" aria-hidden />
            <p className="font-medium text-gray-900">No entities to display</p>
            <p className="text-xs text-gray-600">Run normalization or load a table with columns to generate an ER diagram.</p>
          </div>
        ) : (
          <div className="flex h-[600px] w-full">
            <div
              className="nf-diagram relative min-w-0 flex-1"
              role="region"
              aria-label={`Interactive ${LABELS[notation]} ER diagram`}
            >
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={ERD_NODE_TYPES}
                edgeTypes={ERD_EDGE_TYPES}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={(_, node) => {
                  if (node.data.entity) {
                    setSelectedEntityId(node.data.entity.id);
                    setSelectedRelId(null);
                  } else if (node.data.relationship) {
                    setSelectedRelId(node.data.relationship.id);
                    setSelectedEntityId(null);
                  } else if (node.data.junction) {
                    setSelectedEntityId(node.data.junction.junctionId);
                    setSelectedRelId(null);
                  }
                }}
                onEdgeClick={(_, edge) => {
                  const rel = edge.data?.layoutEdge?.relationship;
                  if (rel) {
                    setSelectedRelId(rel.id);
                    setSelectedEntityId(null);
                  }
                }}
                onPaneClick={() => {
                  setSelectedEntityId(null);
                  setSelectedRelId(null);
                }}
                onNodeMouseEnter={(_, node) => {
                  if (node.data.kind === 'entity' || node.data.kind === 'diamond') {
                    setHoveredNodeId(node.id);
                  }
                }}
                onNodeMouseLeave={() => setHoveredNodeId(null)}
                fitView
                fitViewOptions={{ padding: 0.14, maxZoom: 1.15 }}
                minZoom={0.15}
                maxZoom={2.5}
                nodesConnectable={false}
                elementsSelectable
                proOptions={{ hideAttribution: true }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={18}
                  size={1.2}
                  color="var(--nf-border-strong)"
                />
                {showMinimap && model.entities.length > 1 && (
                  <MiniMap
                    pannable
                    zoomable
                    nodeColor="var(--nf-border-strong)"
                    maskColor={theme === 'dark' ? 'rgba(9,9,11,0.55)' : 'rgba(250,250,250,0.65)'}
                    style={{
                      backgroundColor: 'var(--nf-surface)',
                      border: '1px solid var(--nf-border)',
                      borderRadius: 8,
                    }}
                  />
                )}
              </ReactFlow>
            </div>

            {(selectedEntity || selectedRelationship) && (
              <ErdInspector
                model={model}
                entity={selectedEntity}
                relationship={selectedRelationship}
                onSelectEntity={focusEntity}
                onClose={() => {
                  setSelectedEntityId(null);
                  setSelectedRelId(null);
                }}
              />
            )}
          </div>
        )}

        {/* Notation Legend Footer */}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-gray-200 bg-gray-50 px-4 py-2 text-xs text-gray-600">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {LEGEND[notation].map((l, i) =>
              i === 0 ? (
                <strong key={l} className="font-medium text-gray-800">
                  {l}
                </strong>
              ) : (
                <span key={l}>{l}</span>
              ),
            )}
          </div>
          <span className="text-gray-600">Drag entities to rearrange · Click to inspect · Scroll to zoom</span>
        </div>
      </div>
    </div>
  );
}

export function ErdSection({ relations }: Props) {
  return (
    <ReactFlowProvider>
      <ErdCanvasInner relations={relations} />
    </ReactFlowProvider>
  );
}
