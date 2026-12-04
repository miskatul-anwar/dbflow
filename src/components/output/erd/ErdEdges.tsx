import { memo } from 'react';
import { BaseEdge, useInternalNode, type EdgeProps } from '@xyflow/react';
import type { CrowMarker } from '../../../services/erd/erdModel';
import type { ErdLayoutEdge, ErdLayoutNode } from '../../../services/erd/erdLayout';
import type { ErdNodeData } from './ErdNodes';

/** Live 60fps canvas geometry: ray intersection from a dragged node's center onto its visual boundary. */
function boundaryAnchor(node: ErdLayoutNode, target: { x: number; y: number }): { x: number; y: number } {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;
  const hw = Math.max(1, node.width / 2);
  const hh = Math.max(1, node.height / 2);
  if (Math.hypot(dx, dy) < 1e-4) return { x: cx, y: cy };
  if (node.kind === 'diamond') {
    const denom = Math.abs(dx) / hw + Math.abs(dy) / hh;
    const t = denom > 0 ? 1 / denom : 1;
    return { x: cx + dx * t, y: cy + dy * t };
  }
  if (node.kind === 'attribute' || node.kind === 'junction-dot') {
    const denom = Math.hypot(dx / hw, dy / hh);
    const t = denom > 0 ? 1 / denom : 1;
    return { x: cx + dx * t, y: cy + dy * t };
  }
  const tx = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity;
  const ty = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

export interface ErdEdgeData extends Record<string, unknown> {
  layoutEdge: ErdLayoutEdge;
  highlighted?: boolean;
  dimmed?: boolean;
}

function liveBox(
  internal: ReturnType<typeof useInternalNode>,
): ErdLayoutNode | null {
  if (!internal) return null;
  const d = internal.data as ErdNodeData | undefined;
  const x = internal.internals.positionAbsolute.x;
  const y = internal.internals.positionAbsolute.y;
  const width = internal.measured.width ?? d?.width ?? 180;
  const height = internal.measured.height ?? d?.height ?? 60;
  return {
    id: internal.id,
    kind: d?.kind ?? 'entity',
    x,
    y,
    width,
    height,
    label: d?.label ?? '',
  };
}

function CrowEndSymbol({
  x,
  y,
  ux,
  uy,
  marker,
  stroke,
}: {
  x: number;
  y: number;
  ux: number;
  uy: number;
  marker: CrowMarker;
  stroke: string;
}) {
  const px = -uy;
  const py = ux;
  const bar = (dist: number, key: string) => {
    const bx = x + ux * dist;
    const by = y + uy * dist;
    return (
      <line
        key={key}
        x1={bx - px * 6.5}
        y1={by - py * 6.5}
        x2={bx + px * 6.5}
        y2={by + py * 6.5}
        stroke={stroke}
        strokeWidth={1.7}
        strokeLinecap="round"
      />
    );
  };
  const circle = (dist: number, key: string) => (
    <circle
      key={key}
      cx={x + ux * dist}
      cy={y + uy * dist}
      r={4.2}
      fill="var(--nf-bg)"
      stroke={stroke}
      strokeWidth={1.7}
    />
  );
  const foot = (key: string) => {
    const bx = x + ux * 11;
    const by = y + uy * 11;
    return (
      <path
        key={key}
        d={`M ${bx} ${by} L ${x + px * 6.5} ${y + py * 6.5} M ${bx} ${by} L ${x - px * 6.5} ${y - py * 6.5}`}
        fill="none"
        stroke={stroke}
        strokeWidth={1.7}
        strokeLinecap="round"
      />
    );
  };

  switch (marker) {
    case 'one-exact':
      return (
        <>
          {bar(5, 'b1')}
          {bar(10.5, 'b2')}
        </>
      );
    case 'one-optional':
      return (
        <>
          {bar(5, 'b1')}
          {circle(13, 'c1')}
        </>
      );
    case 'many-mandatory':
      return (
        <>
          {foot('f')}
          {bar(13.5, 'b1')}
        </>
      );
    case 'many-optional':
    default:
      return (
        <>
          {foot('f')}
          {circle(16.5, 'c1')}
        </>
      );
  }
}

export const ErdEdge = memo(function ErdEdge({ id, source, target, data, selected }: EdgeProps) {
  const srcNode = useInternalNode(source);
  const tgtNode = useInternalNode(target);
  const d = data as ErdEdgeData | undefined;
  const edge = d?.layoutEdge;
  const src = liveBox(srcNode);
  const tgt = liveBox(tgtNode);
  if (!edge || !src || !tgt) return null;

  const active = Boolean(selected || d?.highlighted);
  const stroke = active ? 'var(--nf-accent)' : edge.kind === 'chen-attr' ? 'var(--nf-border-strong)' : 'var(--nf-text-2)';
  const strokeWidth = active ? 2.2 : edge.kind === 'chen-attr' ? 1.2 : 1.6;
  const opacity = d?.dimmed ? 0.25 : 1;

  // Self-referencing loop
  if (src.id === tgt.id) {
    const rx = src.x + src.width;
    const ry = src.y + 22;
    const loopW = 40;
    const loopH = Math.min(54, Math.max(30, src.height - 32));
    const path = `M ${rx} ${ry} C ${rx + loopW} ${ry}, ${rx + loopW} ${ry + loopH}, ${rx} ${ry + loopH}`;
    return (
      <g style={{ opacity }}>
        <BaseEdge
          id={id}
          path={path}
          interactionWidth={16}
          style={{
            stroke,
            strokeWidth,
            strokeDasharray: edge.identifying === false ? '6 4' : undefined,
          }}
        />
      </g>
    );
  }

  const sc = { x: src.x + src.width / 2, y: src.y + src.height / 2 };
  const tc = { x: tgt.x + tgt.width / 2, y: tgt.y + tgt.height / 2 };
  const p1 = boundaryAnchor(src, tc);
  const p2 = boundaryAnchor(tgt, sc);
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / dist;
  const uy = dy / dist;
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  const straightPath = `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`;

  if (edge.kind === 'chen-attr') {
    return (
      <g style={{ opacity }}>
        <path d={straightPath} fill="none" stroke={stroke} strokeWidth={strokeWidth} />
      </g>
    );
  }

  if (edge.kind === 'chen-rel') {
    const ox = -uy * 2.4;
    const oy = ux * 2.4;
    const lx = mx - uy * 13;
    const ly = my + ux * 13;
    return (
      <g style={{ opacity }}>
        {edge.totalParticipation ? (
          <>
            <path d={`M ${p1.x + ox} ${p1.y + oy} L ${p2.x + ox} ${p2.y + oy}`} fill="none" stroke={stroke} strokeWidth={strokeWidth} />
            <path d={`M ${p1.x - ox} ${p1.y - oy} L ${p2.x - ox} ${p2.y - oy}`} fill="none" stroke={stroke} strokeWidth={strokeWidth} />
            <path d={straightPath} fill="none" stroke="transparent" strokeWidth={16} className="react-flow__edge-interaction" />
          </>
        ) : (
          <BaseEdge id={id} path={straightPath} interactionWidth={16} style={{ stroke, strokeWidth }} />
        )}
        {edge.chenCardinality && (
          <g className="pointer-events-none">
            <rect x={lx - 10} y={ly - 9} width={20} height={18} rx={4} fill="var(--nf-bg)" />
            <text x={lx} y={ly + 4} textAnchor="middle" className="fill-[var(--nf-text)] text-[11px] font-semibold">
              {edge.chenCardinality}
            </text>
          </g>
        )}
      </g>
    );
  }

  if (edge.kind === 'barker') {
    const px = -uy;
    const py = ux;
    const bx = p1.x + ux * 11;
    const by = p1.y + uy * 11;
    const uidX = p1.x + ux * 15;
    const uidY = p1.y + uy * 15;
    return (
      <g style={{ opacity }}>
        <path
          d={`M ${p1.x} ${p1.y} L ${mx} ${my}`}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={edge.childOptional ? '5 4' : undefined}
        />
        <path
          d={`M ${mx} ${my} L ${p2.x} ${p2.y}`}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={edge.parentTotal ? undefined : '5 4'}
        />
        <path d={straightPath} fill="none" stroke="transparent" strokeWidth={16} className="react-flow__edge-interaction" />
        {!edge.oneToOne && (
          <path
            d={`M ${bx} ${by} L ${p1.x + px * 6.5} ${p1.y + py * 6.5} M ${bx} ${by} L ${p1.x - px * 6.5} ${p1.y - py * 6.5}`}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        )}
        {edge.identifying && (
          <line
            x1={uidX - px * 6.5}
            y1={uidY - py * 6.5}
            x2={uidX + px * 6.5}
            y2={uidY + py * 6.5}
            stroke={stroke}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
        )}
      </g>
    );
  }

  if (edge.kind === 'uml-assoc' || edge.kind === 'uml-assoc-class') {
    const renderMult = (pt: { x: number; y: number }, dirX: number, dirY: number, text: string) => {
      const lx = pt.x + dirX * 22 - dirY * 12;
      const ly = pt.y + dirY * 22 + dirX * 12;
      const w = Math.max(28, text.length * 7 + 8);
      return (
        <g className="pointer-events-none">
          <rect x={lx - w / 2} y={ly - 8} width={w} height={16} rx={3} fill="var(--nf-bg)" />
          <text x={lx} y={ly + 3.5} textAnchor="middle" className="fill-[var(--nf-text)] font-mono text-[10px] font-semibold">
            {text}
          </text>
        </g>
      );
    };
    return (
      <g style={{ opacity }}>
        <BaseEdge
          id={id}
          path={straightPath}
          interactionWidth={16}
          style={{
            stroke,
            strokeWidth,
            strokeDasharray: edge.kind === 'uml-assoc-class' ? '5 4' : undefined,
          }}
        />
        {edge.sourceMult && renderMult(p1, ux, uy, edge.sourceMult)}
        {edge.targetMult && renderMult(p2, -ux, -uy, edge.targetMult)}
        {edge.label && (
          <g className="pointer-events-none">
            <rect
              x={mx - Math.min(90, edge.label.length * 3.5 + 8)}
              y={my - 9}
              width={Math.min(180, edge.label.length * 7 + 16)}
              height={18}
              rx={4}
              fill="var(--nf-surface)"
              stroke="var(--nf-border)"
            />
            <text x={mx} y={my + 3.5} textAnchor="middle" className="fill-[var(--nf-text-2)] text-[10px]">
              {edge.label}
            </text>
          </g>
        )}
      </g>
    );
  }

  // Crow's foot (IE)
  return (
    <g style={{ opacity }}>
      <BaseEdge
        id={id}
        path={straightPath}
        interactionWidth={16}
        style={{
          stroke,
          strokeWidth,
          strokeDasharray: edge.identifying === false ? '6 4' : undefined,
        }}
      />
      {edge.parentMarker && <CrowEndSymbol x={p1.x} y={p1.y} ux={ux} uy={uy} marker={edge.parentMarker} stroke={stroke} />}
      {edge.childMarker && <CrowEndSymbol x={p2.x} y={p2.y} ux={-ux} uy={-uy} marker={edge.childMarker} stroke={stroke} />}
      {active && edge.label && (
        <g className="pointer-events-none">
          <rect
            x={mx - Math.min(100, edge.label.length * 3.4 + 10)}
            y={my - 10}
            width={Math.min(200, edge.label.length * 6.8 + 20)}
            height={20}
            rx={4}
            fill="var(--nf-surface)"
            stroke="var(--nf-accent)"
          />
          <text x={mx} y={my + 3.5} textAnchor="middle" className="fill-[var(--nf-text)] font-mono text-[10px] font-medium">
            {edge.label}
          </text>
        </g>
      )}
    </g>
  );
});

export const ERD_EDGE_TYPES = {
  erdEdge: ErdEdge,
};
