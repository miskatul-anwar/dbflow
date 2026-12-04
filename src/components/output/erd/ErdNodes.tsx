import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  visibleEntityAttributes,
  type ErdAttribute,
  type ErdEntity,
  type ErdJunctionLink,
  type ErdNotation,
  type ErdRelationship,
} from '../../../services/erd/erdModel';

export interface ErdNodeData extends Record<string, unknown> {
  kind: 'entity' | 'diamond' | 'attribute' | 'junction-dot';
  notation: ErdNotation;
  showAttributes: boolean;
  label: string;
  width: number;
  height: number;
  entity?: ErdEntity;
  relationship?: ErdRelationship;
  junction?: ErdJunctionLink;
  attribute?: ErdAttribute;
  isIdentifying?: boolean;
  ownAttributesOnly?: boolean;
  highlighted?: boolean;
  dimmed?: boolean;
}

const hiddenHandleStyle = {
  opacity: 0,
  width: 6,
  height: 6,
  minWidth: 0,
  minHeight: 0,
  pointerEvents: 'none' as const,
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
};

function HiddenHandles() {
  return (
    <>
      <Handle type="target" position={Position.Top} style={hiddenHandleStyle} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={hiddenHandleStyle} isConnectable={false} />
    </>
  );
}

export const ErdEntityNode = memo(function ErdEntityNode({ data, selected }: NodeProps) {
  const d = data as ErdNodeData;
  const entity = d.entity;
  if (!entity) return null;

  const active = Boolean(selected || d.highlighted);
  const dimClass = d.dimmed ? 'opacity-35' : 'opacity-100';

  if (d.notation === 'chen') {
    return (
      <div
        style={{ width: d.width, height: d.height }}
        className={`relative flex items-center justify-center rounded-sm border bg-white px-3 transition-opacity duration-150 ${dimClass} ${
          active
            ? 'border-[var(--nf-accent)] ring-2 ring-[var(--nf-accent)]/25'
            : 'border-gray-400 hover:border-gray-600'
        }`}
      >
        <HiddenHandles />
        {entity.isWeak && (
          <div className="pointer-events-none absolute inset-[4px] rounded-[1px] border border-gray-400" />
        )}
        <span className="truncate text-xs font-semibold tracking-wide text-gray-900">{d.label}</span>
      </div>
    );
  }

  const attrs = visibleEntityAttributes(entity, d.notation, d.showAttributes, d.ownAttributesOnly);
  const radiusClass = d.notation === 'barker' ? 'rounded-xl' : d.notation === 'uml' ? 'rounded-sm' : 'rounded-lg';
  const hasPk = attrs.some(a => a.isPk);
  const hasNonPk = attrs.some(a => !a.isPk);
  let sepShown = false;

  return (
    <div
      style={{ width: d.width, minHeight: d.height }}
      className={`relative overflow-hidden border bg-white transition-opacity duration-150 ${radiusClass} ${dimClass} ${
        active
          ? 'border-[var(--nf-accent)] shadow-md ring-2 ring-[var(--nf-accent)]/25'
          : 'border-gray-300 shadow-xs hover:border-gray-400'
      }`}
    >
      <HiddenHandles />
      {/* Entity Header */}
      <div
        className={`flex h-10 items-center gap-2 border-b border-gray-200 bg-gray-100 px-3 ${
          d.notation === 'uml' ? 'justify-center' : 'justify-between'
        }`}
      >
        <span className="truncate text-xs font-semibold tracking-wide text-gray-900" title={entity.displayName}>
          {d.label}
        </span>
        {d.notation !== 'uml' && (
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-gray-600">
            {entity.rowCount > 0 ? `${entity.rowCount.toLocaleString()}r` : `${entity.attributes.length}c`}
          </span>
        )}
      </div>

      {/* Entity Attributes */}
      {attrs.length > 0 && (
        <div className="py-1.5">
          {attrs.map(attr => {
            const showSep = d.notation === 'crow' && hasPk && hasNonPk && !attr.isPk && !sepShown;
            if (showSep) sepShown = true;

            if (d.notation === 'crow') {
              return (
                <div key={attr.name}>
                  {showSep && <div className="mx-2 my-1 border-t border-gray-200" />}
                  <div className="flex h-[26px] items-center justify-between gap-2 px-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {attr.isPk && (
                        <span className="inline-flex h-4 items-center rounded bg-teal-100 px-1 font-mono text-[10px] font-semibold text-teal-800">
                          PK
                        </span>
                      )}
                      {attr.isFk && (
                        <span className="inline-flex h-4 items-center rounded bg-blue-100 px-1 font-mono text-[10px] font-semibold text-blue-800">
                          FK
                        </span>
                      )}
                      <span
                        className={`truncate ${attr.isPk ? 'font-medium text-gray-900' : 'text-gray-700'}`}
                        title={attr.name}
                      >
                        {attr.name}
                      </span>
                    </div>
                    {attr.dataType && (
                      <span className="shrink-0 font-mono text-[10px] text-gray-600">{attr.dataType}</span>
                    )}
                  </div>
                </div>
              );
            }

            if (d.notation === 'barker') {
              const marker = attr.isPk ? '#' : attr.isOptional ? 'o' : '*';
              return (
                <div key={attr.name} className="flex h-[26px] items-center gap-2 px-3 text-xs">
                  <span
                    className={`w-3 shrink-0 text-center font-mono text-xs font-bold ${
                      attr.isPk ? 'text-[var(--nf-accent)]' : 'text-gray-600'
                    }`}
                  >
                    {marker}
                  </span>
                  <span
                    className={`truncate ${attr.isPk ? 'font-medium text-gray-900' : 'text-gray-700'}`}
                    title={attr.name}
                  >
                    {attr.name}
                  </span>
                </div>
              );
            }

            // UML
            const tags = [
              attr.isPk && !d.ownAttributesOnly ? 'PK' : '',
              attr.isFk && !d.ownAttributesOnly ? 'FK' : '',
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <div
                key={attr.name}
                className="flex h-[26px] items-center px-3 font-mono text-[11px] text-gray-800"
                title={`${attr.name}${attr.dataType ? ` : ${attr.dataType}` : ''}`}
              >
                <span className={`truncate ${attr.isPk ? 'font-semibold text-gray-900' : ''}`}>
                  {attr.name}
                  {attr.dataType ? <span className="text-gray-600"> : {attr.dataType}</span> : null}
                  {tags ? <span className="text-teal-700"> {`{${tags}}`}</span> : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});

export const ErdDiamondNode = memo(function ErdDiamondNode({ data, selected }: NodeProps) {
  const d = data as ErdNodeData;
  const active = Boolean(selected || d.highlighted);
  const dimClass = d.dimmed ? 'opacity-35' : 'opacity-100';
  const w = d.width;
  const h = d.height;
  const pts = `${w / 2},2 ${w - 2},${h / 2} ${w / 2},${h - 2} 2,${h / 2}`;
  const innerPts = `${w / 2},6.5 ${w - 8},${h / 2} ${w / 2},${h - 6.5} 8,${h / 2}`;

  return (
    <div style={{ width: w, height: h }} className={`relative transition-opacity duration-150 ${dimClass}`}>
      <HiddenHandles />
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible">
        <polygon
          points={pts}
          fill="var(--nf-accent-soft)"
          stroke={active ? 'var(--nf-accent)' : 'var(--nf-border-strong)'}
          strokeWidth={active ? 2 : 1.5}
        />
        {d.isIdentifying && (
          <polygon
            points={innerPts}
            fill="none"
            stroke={active ? 'var(--nf-accent)' : 'var(--nf-border-strong)'}
            strokeWidth={1.2}
          />
        )}
        <text
          x={w / 2}
          y={h / 2 + 4}
          textAnchor="middle"
          className="fill-[var(--nf-text)] text-[11px] font-semibold"
        >
          {d.label.length > 20 ? `${d.label.slice(0, 19)}…` : d.label}
        </text>
      </svg>
    </div>
  );
});

export const ErdAttributeNode = memo(function ErdAttributeNode({ data, selected }: NodeProps) {
  const d = data as ErdNodeData;
  const attr = d.attribute;
  const active = Boolean(selected || d.highlighted);
  const dimClass = d.dimmed ? 'opacity-30' : 'opacity-100';
  const w = d.width;
  const h = d.height;
  const label = d.label.length > 22 ? `${d.label.slice(0, 21)}…` : d.label;

  return (
    <div style={{ width: w, height: h }} className={`relative transition-opacity duration-150 ${dimClass}`}>
      <HiddenHandles />
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible">
        <ellipse
          cx={w / 2}
          cy={h / 2}
          rx={w / 2 - 1}
          ry={h / 2 - 1}
          fill="var(--nf-surface)"
          stroke={active ? 'var(--nf-accent)' : 'var(--nf-border-strong)'}
          strokeWidth={active ? 1.8 : 1.25}
        />
        <text
          x={w / 2}
          y={h / 2 + 3.5}
          textAnchor="middle"
          className={`fill-[var(--nf-text)] text-[11px] ${attr?.isPk ? 'font-semibold underline' : ''}`}
          style={attr?.isPartialKey ? { textDecoration: 'underline', textDecorationStyle: 'dashed' } : undefined}
        >
          {label}
        </text>
      </svg>
    </div>
  );
});

export const ErdJunctionDotNode = memo(function ErdJunctionDotNode({ data }: NodeProps) {
  const d = data as ErdNodeData;
  return (
    <div style={{ width: d.width, height: d.height }} className="relative flex items-center justify-center">
      <HiddenHandles />
      <div className="size-2 rounded-full bg-gray-600" />
    </div>
  );
});

export const ERD_NODE_TYPES = {
  erdEntity: ErdEntityNode,
  erdDiamond: ErdDiamondNode,
  erdAttribute: ErdAttributeNode,
  erdJunctionDot: ErdJunctionDotNode,
};
