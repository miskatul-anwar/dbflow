import { describe, expect, it } from 'vitest';
import { buildErdModel, crowEndMarkers, umlMultiplicity } from './erdModel';
import { applyPositionsToLayout, buildErdLayout } from './erdLayout';
import {
  exportErdDbml,
  exportErdHtml,
  exportErdJson,
  exportErdMermaid,
  exportErdSql,
  exportErdSvg,
} from './erdExport';
import type { BoxRelation } from './boxNotations';

const SAMPLE_RELATIONS: BoxRelation[] = [
  {
    name: 'customers',
    attributes: ['customer_id', 'name', 'email'],
    primaryKey: ['customer_id'],
    foreignKeys: [],
    metadata: {
      rowCount: 120,
      attributeTypes: { customer_id: 'integer', name: 'string', email: 'string' },
    },
    rows: [
      { customer_id: 1, name: 'Ana', email: 'ana@example.com' },
      { customer_id: 2, name: 'Raj', email: null },
    ],
  },
  {
    name: 'orders',
    attributes: ['order_id', 'customer_id', 'total'],
    primaryKey: ['order_id'],
    foreignKeys: [
      {
        attributes: ['customer_id'],
        references: 'customers',
        referencedKey: ['customer_id'],
      },
    ],
    metadata: {
      rowCount: 450,
      attributeTypes: { order_id: 'integer', customer_id: 'integer', total: 'decimal' },
    },
    rows: [
      { order_id: 10, customer_id: 1, total: 99.5 },
      { order_id: 11, customer_id: 1, total: 42.0 },
    ],
  },
  {
    name: 'products',
    attributes: ['product_id', 'title'],
    primaryKey: ['product_id'],
    foreignKeys: [],
    metadata: { rowCount: 50, attributeTypes: { product_id: 'integer', title: 'string' } },
    rows: [{ product_id: 7, title: 'Pen' }],
  },
  {
    name: 'order_items',
    attributes: ['order_id', 'product_id', 'quantity'],
    primaryKey: ['order_id', 'product_id'],
    foreignKeys: [
      { attributes: ['order_id'], references: 'orders', referencedKey: ['order_id'] },
      { attributes: ['product_id'], references: 'products', referencedKey: ['product_id'] },
    ],
    metadata: {
      rowCount: 900,
      attributeTypes: { order_id: 'integer', product_id: 'integer', quantity: 'integer' },
    },
    rows: [{ order_id: 10, product_id: 7, quantity: 3 }],
  },
];

const STANDALONE_RELATIONS: BoxRelation[] = [
  {
    name: 'cameras',
    attributes: ['camera_model', 'brand', 'price'],
    primaryKey: ['camera_model'],
    foreignKeys: [],
    metadata: { rowCount: 25, attributeTypes: { camera_model: 'string', brand: 'string', price: 'decimal' } },
  },
];

describe('React ERD model, layout, and multi-format exporters', () => {
  it('builds a structured ErdModel with entities, relationships, and junctions', async () => {
    const model = await buildErdModel(SAMPLE_RELATIONS);
    expect(model.isStandalone).toBe(false);
    expect(model.entities).toHaveLength(4);
    expect(model.relationships.length).toBeGreaterThanOrEqual(3);
    expect(model.junctions).toHaveLength(1);
    expect(model.junctions[0].junctionName).toBe('order_items');
    expect(model.danglingReferences).toEqual([]);
  });

  it('marks schemas with no foreign keys as standalone with zero dangling edges', async () => {
    const model = await buildErdModel(STANDALONE_RELATIONS);
    expect(model.isStandalone).toBe(true);
    expect(model.entities).toHaveLength(1);
    expect(model.relationships).toHaveLength(0);
    expect(model.danglingReferences).toEqual([]);

    const layout = buildErdLayout(model, 'crow', true, 'TB');
    expect(layout.nodes).toHaveLength(1);
    expect(layout.edges).toHaveLength(0);
    const svg = exportErdSvg(layout, model, 'dark');
    expect(svg).toContain('Standalone schema');
    expect(svg).toContain('#0E1117');
  });

  it('handles empty attributeTypes on 1NF child tables without dropping entities or edges', async () => {
    const childWithoutTypes: BoxRelation[] = [
      {
        name: 'cameras',
        attributes: ['camera_id', 'brand'],
        primaryKey: ['camera_id'],
        foreignKeys: [],
        metadata: { rowCount: 10, attributeTypes: { camera_id: 'integer', brand: 'string' } },
      },
      {
        name: 'relation_1',
        attributes: ['camera_id', 'connectivity'],
        primaryKey: ['camera_id', 'connectivity'],
        foreignKeys: [{ attributes: ['camera_id'], references: 'cameras', referencedKey: ['camera_id'] }],
        metadata: { rowCount: 24, attributeTypes: {} },
      },
    ];
    const model = await buildErdModel(childWithoutTypes);
    expect(model.isStandalone).toBe(false);
    expect(model.entities).toHaveLength(2);
    expect(model.relationships).toHaveLength(1);

    const layout = buildErdLayout(model, 'crow', true, 'TB');
    expect(layout.nodes).toHaveLength(2);
    expect(layout.edges).toHaveLength(1);
    const svg = exportErdSvg(layout, model, 'light');
    expect(svg).toContain('RELATION_1');
    expect(svg).toContain('connectivity');
  });

  it('produces valid finite layouts and vector SVGs for all 4 notations in light, dark, and print themes', async () => {
    const model = await buildErdModel(SAMPLE_RELATIONS);
    for (const notation of ['crow', 'chen', 'barker', 'uml'] as const) {
      for (const direction of ['TB', 'LR'] as const) {
        const layout = buildErdLayout(model, notation, true, direction);
        expect(layout.nodes.length).toBeGreaterThan(0);
        for (const n of layout.nodes) {
          expect(Number.isFinite(n.x)).toBe(true);
          expect(Number.isFinite(n.y)).toBe(true);
          expect(n.width).toBeGreaterThan(0);
          expect(n.height).toBeGreaterThan(0);
        }
        for (const theme of ['light', 'dark', 'print'] as const) {
          const svg = exportErdSvg(layout, model, theme);
          expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
          expect(svg).toContain('</svg>');
        }
      }
    }
  });

  it('preserves user-dragged node positions when exporting', async () => {
    const model = await buildErdModel(SAMPLE_RELATIONS);
    const layout = buildErdLayout(model, 'crow', true, 'TB');
    const first = layout.nodes[0];
    const moved = applyPositionsToLayout(layout, new Map([[first.id, { x: 777, y: 555 }]]));
    expect(moved.nodes[0].x).toBe(777);
    expect(moved.nodes[0].y).toBe(555);
  });

  it('escapes hostile entity and attribute names against XSS in SVG and HTML exports', async () => {
    const hostile: BoxRelation[] = [
      {
        name: '<script>alert(1)</script>',
        attributes: ['id" onclick="evil()', 'name & <tag>'],
        primaryKey: ['id" onclick="evil()'],
        foreignKeys: [],
        metadata: { rowCount: 1, attributeTypes: {} },
      },
    ];
    const model = await buildErdModel(hostile);
    const layout = buildErdLayout(model, 'crow', true, 'TB');
    const svg = exportErdSvg(layout, model, 'light');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;SCRIPT&gt;');

    const html = exportErdHtml(svg, exportErdSvg(layout, model, 'dark'), model, 'crow', 'light');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('<!DOCTYPE html>');
  });

  it('exports clean Mermaid, DBML, JSON, and SQL DDL sources', async () => {
    const model = await buildErdModel(SAMPLE_RELATIONS);
    const layout = buildErdLayout(model, 'crow', true, 'TB');

    const mmd = exportErdMermaid(model);
    expect(mmd).toContain('erDiagram');
    expect(mmd).toContain('customers');
    expect(mmd).toContain('orders');

    const dbml = exportErdDbml(model);
    expect(dbml).toContain('Table "customers"');
    expect(dbml).toContain('Ref: "orders"."customer_id"');

    // Verify quotes in DBML Ref targets/columns are safely escaped
    const quotedDbml = exportErdDbml({
      ...model,
      entities: model.entities.map(e => ({ ...e, displayName: `t"q_${e.displayName}` })),
    });
    expect(quotedDbml).toContain('Ref: "t\\"q_orders"');

    const json = JSON.parse(exportErdJson(model, layout));
    expect(json.format).toBe('dbe2-erd');
    expect(json.entities).toHaveLength(4);

    const sql = exportErdSql(model, {
      sqlDialect: 'postgresql',
      sqlIncludeDropTable: true,
      sqlIncludeFkIndexes: true,
      sqlIncludeComments: true,
    });
    expect(sql).toContain('DROP TABLE IF EXISTS');
    expect(sql).toContain('CREATE TABLE "orders"');
    expect(sql).toContain('FOREIGN KEY ("customer_id") REFERENCES "customers"');
    expect(sql).toContain('CREATE INDEX');
  });

  it('computes UML multiplicity and Crow markers accurately', () => {
    expect(umlMultiplicity(true, false)).toBe('1..1');
    expect(umlMultiplicity(false, false)).toBe('0..1');
    expect(umlMultiplicity(true, true)).toBe('1..*');
    expect(umlMultiplicity(false, true)).toBe('0..*');

    const markers = crowEndMarkers({
      id: 'r1',
      parentId: 'e0',
      parentName: 'p',
      childId: 'e1',
      childName: 'c',
      columns: ['p_id'],
      referencedColumns: ['p_id'],
      childOptional: false,
      parentTotal: false,
      identifying: false,
      oneToOne: false,
      label: 'HAS',
    });
    expect(markers.parent).toBe('one-exact');
    expect(markers.child).toBe('many-optional');
  });
});
