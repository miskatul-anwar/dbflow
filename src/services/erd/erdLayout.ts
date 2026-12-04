/**
 * Deterministic layered + radial layout engine for all four academic ER notations
 * (Crow's foot / IE, Chen, Barker, UML). Produces exact bounding boxes and coordinates
 * shared by the interactive React Flow canvas and the standalone SVG/PNG/HTML exporters.
 */
import {
  crowEndMarkers,
  umlMultiplicity,
  visibleEntityAttributes,
  type CrowMarker,
  type ErdAttribute,
  type ErdDirection,
  type ErdEntity,
  type ErdJunctionLink,
  type ErdModel,
  type ErdNotation,
  type ErdRelationship,
} from './erdModel';

export type ErdNodeKind = 'entity' | 'diamond' | 'attribute' | 'junction-dot';

export interface ErdLayoutNode {
  id: string;
  kind: ErdNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  entity?: ErdEntity;
  relationship?: ErdRelationship;
  junction?: ErdJunctionLink;
  attribute?: ErdAttribute;
  ownerId?: string;
  isIdentifying?: boolean;
  /** True for UML association class boxes (only own non-FK attributes shown). */
  ownAttributesOnly?: boolean;
}

export interface ErdLayoutEdge {
  id: string;
  source: string;
  target: string;
  kind: 'crow' | 'barker' | 'uml-assoc' | 'uml-assoc-class' | 'chen-rel' | 'chen-attr';
  label?: string;
  columns?: string[];
  referencedColumns?: string[];
  identifying?: boolean;
  childOptional?: boolean;
  parentTotal?: boolean;
  oneToOne?: boolean;
  parentMarker?: CrowMarker;
  childMarker?: CrowMarker;
  sourceMult?: string;
  targetMult?: string;
  chenCardinality?: '1' | 'N' | 'M';
  totalParticipation?: boolean;
  relationship?: ErdRelationship;
}

export interface ErdLayoutGraph {
  notation: ErdNotation;
  direction: ErdDirection;
  showAttributes: boolean;
  nodes: ErdLayoutNode[];
  edges: ErdLayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

const CHAR_W = 7.4;
const MONO_W = 6.9;

export function measureEntityBox(
  entity: ErdEntity,
  notation: ErdNotation,
  showAttributes: boolean,
  ownOnly = false,
): { width: number; height: number } {
  if (notation === 'chen') {
    const title = entity.displayName.toUpperCase();
    const w = Math.max(128, Math.min(280, Math.round(title.length * 8.4 + 40)));
    const h = entity.isWeak ? 54 : 46;
    return { width: w, height: h };
  }
  const attrs = visibleEntityAttributes(entity, notation, showAttributes, ownOnly);
  const titleLen = entity.displayName.length;
  let maxRowW = Math.round(titleLen * 8.6 + 68);
  for (const a of attrs) {
    if (notation === 'crow') {
      const badgeW = a.isPk && a.isFk ? 56 : a.isPk || a.isFk ? 38 : 16;
      const nameW = Math.round(a.name.length * CHAR_W);
      const typeW = a.dataType ? Math.round(a.dataType.length * MONO_W + 20) : 12;
      maxRowW = Math.max(maxRowW, badgeW + nameW + typeW + 44);
    } else if (notation === 'barker') {
      const nameW = Math.round(a.name.length * CHAR_W);
      maxRowW = Math.max(maxRowW, nameW + 64);
    } else {
      const tags = [a.isPk && !ownOnly ? 'PK' : '', a.isFk && !ownOnly ? 'FK' : ''].filter(Boolean).join(', ');
      const line = `${a.name}${a.dataType ? ` : ${a.dataType}` : ''}${tags ? ` {${tags}}` : ''}`;
      maxRowW = Math.max(maxRowW, Math.round(line.length * MONO_W + 36));
    }
  }
  const width = Math.max(196, Math.min(390, maxRowW));
  const headerH = 40;
  const rowH = 26;
  const hasPkSeparator = notation === 'crow' && attrs.some(a => a.isPk) && attrs.some(a => !a.isPk);
  const bodyH = attrs.length > 0 ? attrs.length * rowH + (hasPkSeparator ? 10 : 8) + 6 : notation === 'uml' ? 20 : 4;
  return { width, height: headerH + bodyH };
}

function measureDiamond(label: string): { width: number; height: number } {
  const w = Math.max(112, Math.min(220, Math.round(label.length * 7.8 + 54)));
  const h = Math.max(58, Math.round(w * 0.48));
  return { width: w, height: h };
}

function measureOval(name: string): { width: number; height: number } {
  const w = Math.max(88, Math.min(200, Math.round(name.length * 7.2 + 34)));
  return { width: w, height: 34 };
}

/**
 * Connected-component layered layout (Sugiyama-style ranking + barycenter ordering),
 * with isolated/standalone nodes placed in a clean balanced grid.
 */
function layoutDirectedGraph(
  nodes: ErdLayoutNode[],
  directedPairs: Array<[string, string]>,
  direction: ErdDirection,
  rankGap: number,
  nodeGap: number,
  componentGap: number,
): void {
  if (nodes.length === 0) return;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const adjOut = new Map<string, string[]>();
  const adjUndir = new Map<string, Set<string>>();
  for (const n of nodes) {
    adjOut.set(n.id, []);
    adjUndir.set(n.id, new Set());
  }
  for (const [u, v] of directedPairs) {
    if (u === v || !byId.has(u) || !byId.has(v)) continue;
    adjOut.get(u)!.push(v);
    adjUndir.get(u)!.add(v);
    adjUndir.get(v)!.add(u);
  }

  // Split into connected components vs isolated standalone nodes.
  const visited = new Set<string>();
  const connectedComps: ErdLayoutNode[][] = [];
  const isolated: ErdLayoutNode[] = [];
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    if ((adjUndir.get(n.id)?.size ?? 0) === 0) {
      visited.add(n.id);
      isolated.push(n);
      continue;
    }
    const comp: ErdLayoutNode[] = [];
    const queue = [n.id];
    visited.add(n.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(byId.get(cur)!);
      for (const nb of adjUndir.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    connectedComps.push(comp);
  }

  // Largest components first so the primary schema anchors the top-left.
  connectedComps.sort((a, b) => b.length - a.length);

  let cursorX = 0;
  let cursorY = 0;
  let rowMaxH = 0;
  const maxRowW = 1480;

  for (const comp of connectedComps) {
    const compIds = new Set(comp.map(n => n.id));
    // Cycle-safe longest-path ranking.
    const inDeg = new Map<string, number>();
    for (const n of comp) inDeg.set(n.id, 0);
    const localOut = new Map<string, string[]>();
    for (const n of comp) {
      const outs = (adjOut.get(n.id) ?? []).filter(t => compIds.has(t));
      localOut.set(n.id, outs);
      for (const t of outs) inDeg.set(t, (inDeg.get(t) ?? 0) + 1);
    }

    const rank = new Map<string, number>();
    const queue: string[] = [];
    for (const n of comp) {
      if ((inDeg.get(n.id) ?? 0) === 0) {
        rank.set(n.id, 0);
        queue.push(n.id);
      }
    }
    if (queue.length === 0) {
      // Pure cycle: seed from node with highest out-degree.
      const seed = comp.slice().sort((a, b) => (localOut.get(b.id)?.length ?? 0) - (localOut.get(a.id)?.length ?? 0))[0];
      rank.set(seed.id, 0);
      queue.push(seed.id);
    }
    const seenEdgeCount = new Map<string, number>();
    let guard = 0;
    while (queue.length > 0 && guard < comp.length * comp.length + 100) {
      guard += 1;
      const u = queue.shift()!;
      const ru = rank.get(u) ?? 0;
      for (const v of localOut.get(u) ?? []) {
        const nextRank = ru + 1;
        // Guard against cycles by capping rank at comp.length - 1.
        if ((rank.get(v) ?? -1) < nextRank && nextRank < comp.length) {
          rank.set(v, nextRank);
          const count = (seenEdgeCount.get(v) ?? 0) + 1;
          seenEdgeCount.set(v, count);
          if (count <= comp.length) queue.push(v);
        }
      }
    }
    for (const n of comp) {
      if (!rank.has(n.id)) rank.set(n.id, 0);
    }

    // Group into layers.
    const maxRank = Math.max(...comp.map(n => rank.get(n.id) ?? 0));
    const layers: ErdLayoutNode[][] = Array.from({ length: maxRank + 1 }, () => []);
    for (const n of comp) layers[rank.get(n.id) ?? 0].push(n);

    // Two barycenter sweeps to reduce edge crossings.
    const posIndex = new Map<string, number>();
    const refreshPos = () => {
      for (const layer of layers) layer.forEach((n, idx) => posIndex.set(n.id, idx));
    };
    refreshPos();
    for (let pass = 0; pass < 2; pass++) {
      for (let l = 1; l < layers.length; l++) {
        layers[l].sort((a, b) => {
          const avg = (id: string) => {
            const parents = comp.filter(p => (localOut.get(p.id) ?? []).includes(id));
            if (parents.length === 0) return posIndex.get(id) ?? 0;
            return parents.reduce((s, p) => s + (posIndex.get(p.id) ?? 0), 0) / parents.length;
          };
          return avg(a.id) - avg(b.id);
        });
        refreshPos();
      }
    }

    // Compute layer dimensions and place nodes centered per layer.
    const primarySpan = (n: ErdLayoutNode) => (direction === 'TB' ? n.width : n.height);
    const crossSpan = (n: ErdLayoutNode) => (direction === 'TB' ? n.height : n.width);
    const layerPrimary = layers.map(layer =>
      layer.reduce((sum, n) => sum + primarySpan(n), 0) + Math.max(0, layer.length - 1) * nodeGap,
    );
    const layerCross = layers.map(layer => Math.max(0, ...layer.map(crossSpan)));
    const maxPrimary = Math.max(0, ...layerPrimary);
    const totalCross = layerCross.reduce((s, v) => s + v, 0) + Math.max(0, layers.length - 1) * rankGap;

    const compW = direction === 'TB' ? maxPrimary : totalCross;
    const compH = direction === 'TB' ? totalCross : maxPrimary;

    if (cursorX > 0 && cursorX + compW > maxRowW) {
      cursorX = 0;
      cursorY += rowMaxH + componentGap;
      rowMaxH = 0;
    }

    let crossOffset = 0;
    for (let l = 0; l < layers.length; l++) {
      const layer = layers[l];
      let primOffset = Math.round((maxPrimary - layerPrimary[l]) / 2);
      for (const n of layer) {
        if (direction === 'TB') {
          n.x = cursorX + primOffset;
          n.y = cursorY + crossOffset + Math.round((layerCross[l] - n.height) / 2);
        } else {
          n.x = cursorX + crossOffset + Math.round((layerCross[l] - n.width) / 2);
          n.y = cursorY + primOffset;
        }
        primOffset += primarySpan(n) + nodeGap;
      }
      crossOffset += layerCross[l] + rankGap;
    }

    cursorX += compW + componentGap;
    rowMaxH = Math.max(rowMaxH, compH);
  }

  // Place isolated / standalone entities in a neat grid below connected components.
  if (isolated.length > 0) {
    const startY = connectedComps.length > 0 ? cursorY + rowMaxH + componentGap : 0;
    const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(isolated.length))));
    const colWidths = Array.from({ length: cols }, () => 0);
    const rowCount = Math.ceil(isolated.length / cols);
    const rowHeights = Array.from({ length: rowCount }, () => 0);
    isolated.forEach((n, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      colWidths[c] = Math.max(colWidths[c], n.width);
      rowHeights[r] = Math.max(rowHeights[r], n.height);
    });
    const colX: number[] = [];
    let accX = 0;
    for (let c = 0; c < cols; c++) {
      colX.push(accX);
      accX += colWidths[c] + nodeGap;
    }
    const rowY: number[] = [];
    let accY = startY;
    for (let r = 0; r < rowCount; r++) {
      rowY.push(accY);
      accY += rowHeights[r] + Math.round(rankGap * 0.7);
    }
    isolated.forEach((n, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      n.x = colX[c] + Math.round((colWidths[c] - n.width) / 2);
      n.y = rowY[r];
    });
  }
}

function computeBounds(nodes: ErdLayoutNode[]): ErdLayoutGraph['bounds'] {
  if (nodes.length === 0) return { minX: 0, minY: 0, maxX: 400, maxY: 240, width: 400, height: 240 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  return { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/** Build the complete positioned layout graph for a given ER model and notation. */
export function buildErdLayout(
  model: ErdModel,
  notation: ErdNotation,
  showAttributes: boolean,
  direction: ErdDirection = 'TB',
): ErdLayoutGraph {
  const nodes: ErdLayoutNode[] = [];
  const edges: ErdLayoutEdge[] = [];
  const directedPairs: Array<[string, string]> = [];

  if (notation === 'chen') {
    const entityById = new Map(model.entities.map(e => [e.id, e]));
    const junctionIds = new Set(model.junctions.map(j => j.junctionId));

    // 1. Entity rectangles (skip junction tables; they become M:N diamonds).
    for (const e of model.entities) {
      if (junctionIds.has(e.id)) continue;
      const { width, height } = measureEntityBox(e, 'chen', false);
      nodes.push({ id: e.id, kind: 'entity', x: 0, y: 0, width, height, label: e.displayName.toUpperCase(), entity: e });
    }

    // 2. Relationship diamonds for non-junction foreign keys.
    for (const rel of model.relationships) {
      if (junctionIds.has(rel.childId) || junctionIds.has(rel.parentId)) continue;
      const child = entityById.get(rel.childId);
      const isIdentifying = Boolean(child?.isWeak && rel.identifying);
      const { width, height } = measureDiamond(rel.label);
      const did = `d_${rel.id}`;
      nodes.push({
        id: did,
        kind: 'diamond',
        x: 0,
        y: 0,
        width,
        height,
        label: rel.label,
        relationship: rel,
        isIdentifying,
      });
      directedPairs.push([rel.parentId, did], [did, rel.childId]);
      edges.push({
        id: `${did}_p`,
        source: rel.parentId,
        target: did,
        kind: 'chen-rel',
        chenCardinality: '1',
        totalParticipation: rel.parentTotal,
        relationship: rel,
      });
      edges.push({
        id: `${did}_c`,
        source: did,
        target: rel.childId,
        kind: 'chen-rel',
        chenCardinality: rel.oneToOne ? '1' : 'N',
        totalParticipation: !rel.childOptional,
        relationship: rel,
      });
    }

    // 3. Junction tables as M:N diamonds.
    for (const j of model.junctions) {
      const label = j.junctionName.toUpperCase();
      const { width, height } = measureDiamond(label);
      const did = `dj_${j.junctionId}`;
      nodes.push({ id: did, kind: 'diamond', x: 0, y: 0, width, height, label, junction: j });
      directedPairs.push([j.entityAId, did], [did, j.entityBId]);
      edges.push({
        id: `${did}_a`,
        source: j.entityAId,
        target: did,
        kind: 'chen-rel',
        chenCardinality: 'M',
        totalParticipation: j.aTotal,
      });
      edges.push({
        id: `${did}_b`,
        source: did,
        target: j.entityBId,
        kind: 'chen-rel',
        chenCardinality: 'N',
        totalParticipation: j.bTotal,
      });
    }

    // Generous skeleton gaps when attribute ovals radiate around entities.
    const skeletonGap = showAttributes ? 250 : 100;
    const nodeGap = showAttributes ? 230 : 80;
    layoutDirectedGraph(nodes, directedPairs, direction, skeletonGap, nodeGap, showAttributes ? 280 : 120);

    // 4. Fan attribute ovals cleanly around each entity and junction diamond.
    if (showAttributes) {
      const nodeMap = new Map(nodes.map(n => [n.id, n]));
      // Compute incident edge angles per owner node so ovals avoid relationship lines.
      const blockedAngles = new Map<string, number[]>();
      const recordAngle = (fromId: string, toId: string) => {
        const a = nodeMap.get(fromId);
        const b = nodeMap.get(toId);
        if (!a || !b) return;
        const ax = a.x + a.width / 2;
        const ay = a.y + a.height / 2;
        const bx = b.x + b.width / 2;
        const by = b.y + b.height / 2;
        const ang = Math.atan2(by - ay, bx - ax);
        blockedAngles.set(fromId, [...(blockedAngles.get(fromId) ?? []), ang]);
        blockedAngles.set(toId, [...(blockedAngles.get(toId) ?? []), Math.atan2(ay - by, ax - bx)]);
      };
      for (const e of edges) recordAngle(e.source, e.target);

      const placeOvals = (owner: ErdLayoutNode, attrs: ErdAttribute[]) => {
        if (attrs.length === 0) return;
        const cx = owner.x + owner.width / 2;
        const cy = owner.y + owner.height / 2;
        const blocked = blockedAngles.get(owner.id) ?? [];
        const rx = owner.width / 2 + 106 + Math.min(180, attrs.length * 10);
        const ry = owner.height / 2 + 78 + Math.min(150, attrs.length * 8);

        // Pick starting angle opposite the average of incident relationship lines.
        let startAngle = -Math.PI / 2;
        if (blocked.length > 0) {
          const sx = blocked.reduce((s, a) => s + Math.cos(a), 0);
          const sy = blocked.reduce((s, a) => s + Math.sin(a), 0);
          if (Math.hypot(sx, sy) > 0.01) startAngle = Math.atan2(-sy, -sx);
        }
        const totalArc = attrs.length <= 4 ? Math.PI * 1.15 : Math.PI * 1.85;
        attrs.forEach((attr, idx) => {
          const frac = attrs.length === 1 ? 0 : idx / (attrs.length - 1) - 0.5;
          const angle = startAngle + frac * totalArc;
          const { width, height } = measureOval(attr.name);
          const aid = `a_${owner.id}_${idx}`;
          nodes.push({
            id: aid,
            kind: 'attribute',
            x: Math.round(cx + Math.cos(angle) * rx - width / 2),
            y: Math.round(cy + Math.sin(angle) * ry - height / 2),
            width,
            height,
            label: attr.name,
            attribute: attr,
            ownerId: owner.id,
          });
          edges.push({ id: `ea_${aid}`, source: owner.id, target: aid, kind: 'chen-attr' });
        });
      };

      const skeletonNodes = nodes.slice();
      for (const n of skeletonNodes) {
        if (n.kind === 'entity' && n.entity) {
          placeOvals(n, n.entity.attributes.filter(a => !a.isFk));
        } else if (n.kind === 'diamond' && n.junction) {
          placeOvals(n, n.junction.ownAttributes);
        }
      }
    }
  } else if (notation === 'uml') {
    // Only collapse a plain junction to a direct M:N line when no other table references it as a parent.
    const referencedAsParent = new Set(model.relationships.map(r => r.parentId));
    const plainJunctionIds = new Set(
      model.entities.filter(e => e.isPlainJunction && !referencedAsParent.has(e.id)).map(e => e.id),
    );
    const junctionById = new Map(model.junctions.map(j => [j.junctionId, j]));

    for (const e of model.entities) {
      if (plainJunctionIds.has(e.id)) continue;
      const ownOnly = junctionById.has(e.id);
      const { width, height } = measureEntityBox(e, 'uml', showAttributes, ownOnly);
      nodes.push({
        id: e.id,
        kind: 'entity',
        x: 0,
        y: 0,
        width,
        height,
        label: e.displayName,
        entity: e,
        ownAttributesOnly: ownOnly,
      });
    }

    for (const rel of model.relationships) {
      if (junctionById.has(rel.childId)) continue;
      directedPairs.push([rel.parentId, rel.childId]);
      edges.push({
        id: `u_${rel.id}`,
        source: rel.parentId,
        target: rel.childId,
        kind: 'uml-assoc',
        sourceMult: umlMultiplicity(!rel.childOptional, false),
        targetMult: umlMultiplicity(rel.parentTotal, !rel.oneToOne),
        columns: rel.columns,
        referencedColumns: rel.referencedColumns,
        relationship: rel,
      });
    }

    for (const j of model.junctions) {
      const atA = umlMultiplicity(j.bTotal, true);
      const atB = umlMultiplicity(j.aTotal, true);
      if (plainJunctionIds.has(j.junctionId)) {
        directedPairs.push([j.entityAId, j.entityBId]);
        edges.push({
          id: `uj_${j.id}`,
          source: j.entityAId,
          target: j.entityBId,
          kind: 'uml-assoc',
          sourceMult: atA,
          targetMult: atB,
          label: j.junctionName,
        });
      } else {
        const midId = `um_${j.id}`;
        nodes.push({ id: midId, kind: 'junction-dot', x: 0, y: 0, width: 12, height: 12, label: '' });
        directedPairs.push([j.entityAId, midId], [midId, j.entityBId], [midId, j.junctionId]);
        edges.push(
          { id: `uj_${j.id}_a`, source: j.entityAId, target: midId, kind: 'uml-assoc', sourceMult: atA },
          { id: `uj_${j.id}_b`, source: midId, target: j.entityBId, kind: 'uml-assoc', targetMult: atB },
          { id: `uj_${j.id}_c`, source: midId, target: j.junctionId, kind: 'uml-assoc-class' },
        );
      }
    }

    layoutDirectedGraph(nodes, directedPairs, direction, 110, 72, 120);
  } else {
    // Crow's foot (IE) or Barker (Oracle CASE)
    for (const e of model.entities) {
      const { width, height } = measureEntityBox(e, notation, showAttributes);
      nodes.push({
        id: e.id,
        kind: 'entity',
        x: 0,
        y: 0,
        width,
        height,
        label: e.displayName.toUpperCase(),
        entity: e,
      });
    }
    for (const rel of model.relationships) {
      if (notation === 'barker') {
        if (rel.parentId === rel.childId) continue;
        // Barker: child above parent so crow's feet point upward ("dead crows don't fly").
        directedPairs.push([rel.childId, rel.parentId]);
        edges.push({
          id: `b_${rel.id}`,
          source: rel.childId,
          target: rel.parentId,
          kind: 'barker',
          childOptional: rel.childOptional,
          parentTotal: rel.parentTotal,
          identifying: rel.identifying,
          oneToOne: rel.oneToOne,
          columns: rel.columns,
          referencedColumns: rel.referencedColumns,
          relationship: rel,
        });
      } else {
        const { parent, child } = crowEndMarkers(rel);
        directedPairs.push([rel.parentId, rel.childId]);
        edges.push({
          id: `c_${rel.id}`,
          source: rel.parentId,
          target: rel.childId,
          kind: 'crow',
          parentMarker: parent,
          childMarker: child,
          identifying: rel.identifying,
          childOptional: rel.childOptional,
          parentTotal: rel.parentTotal,
          oneToOne: rel.oneToOne,
          columns: rel.columns,
          referencedColumns: rel.referencedColumns,
          label: rel.columns.join(', '),
          relationship: rel,
        });
      }
    }
    layoutDirectedGraph(nodes, directedPairs, direction, 116, 72, 120);
  }

  return {
    notation,
    direction,
    showAttributes,
    nodes,
    edges,
    bounds: computeBounds(nodes),
  };
}

/** Apply live user-dragged node positions onto a layout graph before exporting SVG/PNG/HTML. */
export function applyPositionsToLayout(
  layout: ErdLayoutGraph,
  positions: Map<string, { x: number; y: number }>,
): ErdLayoutGraph {
  const nodes = layout.nodes.map(n => {
    const pos = positions.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });
  return { ...layout, nodes, bounds: computeBounds(nodes) };
}
