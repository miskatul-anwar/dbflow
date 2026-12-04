/**
 * ISO/IEC 25010 (SQuaRE) Software Product Quality Verification Suite
 *
 * Verifies all 8 quality characteristics across the Rust engine (`dbe2-core`) and its
 * frontend boundary (`services/api/backend.ts`):
 *   1. Functional Suitability
 *   2. Performance Efficiency
 *   3. Compatibility (Interoperability)
 *   4. Usability (Accessibility & Error Protection)
 *   5. Reliability (Fault Tolerance & Determinism)
 *   6. Security (Injection & XSS Resistance)
 *   7. Maintainability (Single Source of Truth / Backend Boundary)
 *   8. Portability (Cross-Dialect & Cross-Theme)
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { call } from '../services/api/backend';
import { buildErdModel, type ErdNotation } from '../services/erd/erdModel';
import { applyPositionsToLayout, buildErdLayout } from '../services/erd/erdLayout';
import {
  exportErdDbml,
  exportErdHtml,
  exportErdJson,
  exportErdMermaid,
  exportErdSvg,
} from '../services/erd/erdExport';
import { quoteIdentifier } from '../services/api/databaseService';
import type { BoxRelation } from '../services/erd/boxNotations';

const ECOMMERCE_SCHEMA: BoxRelation[] = [
  {
    name: 'customers',
    attributes: ['customer_id', 'name', 'email'],
    primaryKey: ['customer_id'],
    foreignKeys: [],
    metadata: { rowCount: 250, attributeTypes: { customer_id: 'integer', name: 'string', email: 'string' } },
    rows: [
      { customer_id: 1, name: 'Ana', email: 'ana@example.com' },
      { customer_id: 2, name: 'Raj', email: null },
    ],
  },
  {
    name: 'orders',
    attributes: ['order_id', 'customer_id', 'total'],
    primaryKey: ['order_id'],
    foreignKeys: [{ attributes: ['customer_id'], references: 'customers', referencedKey: ['customer_id'] }],
    metadata: { rowCount: 1200, attributeTypes: { order_id: 'integer', customer_id: 'integer', total: 'decimal' } },
    rows: [{ order_id: 10, customer_id: 1, total: 99.5 }],
  },
  {
    name: 'products',
    attributes: ['product_id', 'sku', 'price'],
    primaryKey: ['product_id'],
    foreignKeys: [],
    metadata: { rowCount: 80, attributeTypes: { product_id: 'integer', sku: 'string', price: 'decimal' } },
  },
  {
    name: 'order_items',
    attributes: ['order_id', 'product_id', 'quantity'],
    primaryKey: ['order_id', 'product_id'],
    foreignKeys: [
      { attributes: ['order_id'], references: 'orders', referencedKey: ['order_id'] },
      { attributes: ['product_id'], references: 'products', referencedKey: ['product_id'] },
    ],
    metadata: { rowCount: 3000, attributeTypes: { order_id: 'integer', product_id: 'integer', quantity: 'integer' } },
  },
];

describe('ISO/IEC 25010 (SQuaRE) Software Quality Suite', () => {
  describe('1. Functional Suitability (Completeness & Correctness)', () => {
    it('computes complete ER layouts across all 4 notations and both directions in Rust', async () => {
      const model = await buildErdModel(ECOMMERCE_SCHEMA);
      const notations: ErdNotation[] = ['crow', 'chen', 'barker', 'uml'];
      for (const notation of notations) {
        for (const direction of ['TB', 'LR'] as const) {
          const layout = await buildErdLayout(model, notation, true, direction);
          expect(layout.notation).toBe(notation);
          expect(layout.direction).toBe(direction);
          expect(layout.nodes.length).toBeGreaterThan(0);
          expect(layout.edges.length).toBeGreaterThan(0);
          expect(layout.bounds.width).toBeGreaterThan(0);
          expect(layout.bounds.height).toBeGreaterThan(0);
        }
      }
    });

    it('assesses FD confidence tiers, small-table warnings, and spurious risk reasons in Rust', async () => {
      const res = await call<{
        fds: Array<{ confidenceTier: string; spuriousRiskReason: string | null; interpretation: string }>;
        summary: {
          smallTableRowsThreshold: number;
          counts: { high: number; medium: number; low: number };
          smallTables: Array<{ table: string; rowCount: number }>;
          smallTableFdCount: number;
        };
      }>(
        'fd.assess',
        [
          { lhs: ['a', 'b'], rhs: 'c', confidence: 1.0, coverage: 0.5, table: 'tiny' },
          { lhs: ['x', 'y'], rhs: 'z', confidence: 0.95, coverage: 0.9, table: 'large' },
          { lhs: ['k'], rhs: 'v', confidence: 0.8, coverage: 0.4, table: 'large' },
        ],
        { tiny: 40, large: 500 },
        null,
      );

      expect(res.summary.smallTableRowsThreshold).toBe(100);
      expect(res.summary.counts).toEqual({ high: 1, medium: 1, low: 1 });
      expect(res.summary.smallTableFdCount).toBe(1);
      expect(res.summary.smallTables).toEqual([{ table: 'tiny', rowCount: 40 }]);
      expect(res.fds[0].confidenceTier).toBe('high');
      expect(res.fds[0].spuriousRiskReason).toContain('small table (40 rows)');
      expect(res.fds[1].confidenceTier).toBe('medium');
      expect(res.fds[1].spuriousRiskReason).toContain('90% unique');
      expect(res.fds[2].confidenceTier).toBe('low');
      expect(res.fds[2].spuriousRiskReason).toBeNull();
      expect(res.fds[0].interpretation.length).toBeGreaterThan(20);
    });
  });

  describe('2. Performance Efficiency (Time Behaviour & Capacity)', () => {
    it('lays out and exports a 30-table multi-component schema well within interactive budget (<2s)', async () => {
      const largeSchema: BoxRelation[] = Array.from({ length: 30 }, (_, i) => ({
        name: `entity_${i}`,
        attributes: [`id_${i}`, 'name', 'code', ...(i % 5 !== 0 ? [`id_${i - 1}`] : [])],
        primaryKey: [`id_${i}`],
        foreignKeys:
          i % 5 !== 0
            ? [{ attributes: [`id_${i - 1}`], references: `entity_${i - 1}`, referencedKey: [`id_${i - 1}`] }]
            : [],
        metadata: { rowCount: 100 + i * 10, attributeTypes: {} },
      }));

      const t0 = performance.now();
      const model = await buildErdModel(largeSchema);
      const layout = await buildErdLayout(model, 'crow', true, 'TB');
      const svg = await exportErdSvg(layout, model, 'dark');
      const html = await exportErdHtml(layout, model, 'dark');
      const elapsedMs = performance.now() - t0;

      expect(layout.nodes).toHaveLength(30);
      expect(svg.length).toBeGreaterThan(5000);
      expect(html.length).toBeGreaterThan(10000);
      expect(elapsedMs).toBeLessThan(2000);
    });
  });

  describe('3. Compatibility (Interoperability)', () => {
    it('emits standards-compliant SVG, HTML5, Mermaid, DBML, and versioned JSON', async () => {
      const model = await buildErdModel(ECOMMERCE_SCHEMA);
      const layout = await buildErdLayout(model, 'crow', true, 'TB');

      const svg = await exportErdSvg(layout, model, 'light');
      expect(svg).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/);
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain('role="img"');
      expect(svg).toContain('aria-label="Entity Relationship Diagram (crow)"');

      const html = await exportErdHtml(layout, model, 'light');
      expect(html).toMatch(/^<!DOCTYPE html>/);
      expect(html).toContain('class="svg-light"');
      expect(html).toContain('class="svg-dark"');

      const mermaid = await exportErdMermaid(model);
      expect(mermaid).toMatch(/^erDiagram\n/);
      expect(mermaid).toContain('order_items is a junction table');

      const dbml = await exportErdDbml(model);
      expect(dbml).toContain('Table "customers"');
      expect(dbml).toContain('indexes {');
      expect(dbml).toContain('Ref: "orders"."customer_id" > "customers"."customer_id"');

      const parsed = JSON.parse(await exportErdJson(model, layout));
      expect(parsed.format).toBe('dbe2-erd');
      expect(parsed.version).toBe(1);
      expect(parsed.layout.nodes).toHaveLength(layout.nodes.length);
    });
  });

  describe('4. Usability (Accessibility & User Error Protection)', () => {
    it('renders standalone guidance footer and preserves user-dragged coordinates accurately', async () => {
      const standalone = await buildErdModel([
        {
          name: 'books',
          attributes: ['isbn', 'title'],
          primaryKey: ['isbn'],
          foreignKeys: [],
          metadata: { rowCount: 15, attributeTypes: {} },
        },
      ]);
      const layout = await buildErdLayout(standalone, 'barker', true, 'TB');
      const moved = await applyPositionsToLayout(layout, new Map([[layout.nodes[0].id, { x: 320, y: 180 }]]));
      expect(moved.nodes[0].x).toBe(320);
      expect(moved.nodes[0].y).toBe(180);

      const svg = await exportErdSvg(moved, standalone, 'print');
      expect(svg).toContain('Standalone schema');
      expect(svg).toContain('aria-label="Entity Relationship Diagram (barker)"');
    });
  });

  describe('5. Reliability (Fault Tolerance & Determinism)', () => {
    it('handles empty schemas, self-referencing FKs, and pure FK cycles without NaN or crashes', async () => {
      const emptyModel = await buildErdModel([]);
      const emptyLayout = await buildErdLayout(emptyModel, 'crow', true, 'TB');
      expect(emptyLayout.nodes).toEqual([]);
      expect(emptyLayout.bounds.width).toBeGreaterThan(0);

      const cyclic: BoxRelation[] = [
        {
          name: 'alpha',
          attributes: ['id', 'beta_id', 'parent_id'],
          primaryKey: ['id'],
          foreignKeys: [
            { attributes: ['beta_id'], references: 'beta', referencedKey: ['id'] },
            { attributes: ['parent_id'], references: 'alpha', referencedKey: ['id'] },
          ],
          metadata: { rowCount: 5, attributeTypes: {} },
        },
        {
          name: 'beta',
          attributes: ['id', 'alpha_id'],
          primaryKey: ['id'],
          foreignKeys: [{ attributes: ['alpha_id'], references: 'alpha', referencedKey: ['id'] }],
          metadata: { rowCount: 5, attributeTypes: {} },
        },
      ];
      const model = await buildErdModel(cyclic);
      const l1 = await buildErdLayout(model, 'crow', true, 'TB');
      const l2 = await buildErdLayout(model, 'crow', true, 'TB');
      expect(l1).toEqual(l2); // deterministic
      for (const n of l1.nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
      }
      const svg = await exportErdSvg(l1, model, 'light');
      expect(svg).toContain('<path d="M '); // self-referencing loop rendered
    });
  });

  describe('6. Security (XSS & Injection Resistance)', () => {
    it('neutralizes HTML/SVG script payloads and quotes hostile SQL identifiers across dialects', async () => {
      const hostile: BoxRelation[] = [
        {
          name: '"><img src=x onerror=alert(1)>',
          attributes: ['<script>evil()</script>', "a'b\"c&d"],
          primaryKey: ['<script>evil()</script>'],
          foreignKeys: [],
          metadata: { rowCount: 1, attributeTypes: {} },
        },
      ];
      const model = await buildErdModel(hostile);
      const layout = await buildErdLayout(model, 'uml', true, 'LR');
      const svg = await exportErdSvg(layout, model, 'light');
      const html = await exportErdHtml(layout, model, 'dark');

      expect(svg).not.toContain('<script>');
      expect(svg).not.toContain('<img');
      expect(html).not.toContain('<script>evil()');
      expect(html).not.toContain('<img src=x');

      expect(quoteIdentifier('select', 'postgresql')).toBe('"select"');
      expect(quoteIdentifier('order', 'mysql')).toBe('`order`');
      expect(quoteIdentifier('table', 'sqlite')).toBe('"table"');
    });
  });

  describe('7. Maintainability (Single Source of Truth in Rust)', () => {
    it('keeps ERD layout, ERD exports, FD risk rules, and SQL reserved words out of TypeScript', () => {
      const root = resolve(process.cwd(), 'src');
      const erdLayoutSrc = readFileSync(resolve(root, 'services/erd/erdLayout.ts'), 'utf8');
      const erdExportSrc = readFileSync(resolve(root, 'services/erd/erdExport.ts'), 'utf8');
      const fdSectionSrc = readFileSync(resolve(root, 'components/output/FunctionalDependenciesSection.tsx'), 'utf8');
      const dbServiceSrc = readFileSync(resolve(root, 'services/api/databaseService.ts'), 'utf8');

      // Thin async bridges only
      expect(erdLayoutSrc.split('\n').length).toBeLessThan(100);
      expect(erdLayoutSrc).toContain("call<ErdLayoutGraph>('erd.layout'");
      expect(erdExportSrc.split('\n').length).toBeLessThan(100);
      expect(erdExportSrc).not.toContain('exportErdSql');
      expect(erdExportSrc).toContain("call<string>('erd.exportMermaid'");

      // No FD risk heuristics or threshold constants duplicated in React
      expect(fdSectionSrc).not.toContain('SMALL_TABLE_ROWS');
      expect(fdSectionSrc).not.toContain('function spuriousRiskReason');

      // No TS copy of SQL_RESERVED_KEYWORDS
      expect(dbServiceSrc).not.toContain('SQL_RESERVED_KEYWORDS');
    });
  });

  describe('8. Portability (Cross-Theme & Cross-Dialect)', () => {
    it('supports light, dark, and print SVG themes and all 4 SQL dialects consistently', async () => {
      const model = await buildErdModel(ECOMMERCE_SCHEMA);
      const layout = await buildErdLayout(model, 'chen', true, 'TB');
      const light = await exportErdSvg(layout, model, 'light');
      const dark = await exportErdSvg(layout, model, 'dark');
      const print = await exportErdSvg(layout, model, 'print');

      expect(light).toContain('#F8FAFC');
      expect(dark).toContain('#0E1117');
      expect(print).toContain('#FFFFFF');

      for (const dialect of ['sqlite', 'postgresql', 'mysql', 'ansi'] as const) {
        const quoted = quoteIdentifier('group', dialect);
        expect(quoted).toBe(dialect === 'mysql' ? '`group`' : '"group"');
      }
    });
  });
});
