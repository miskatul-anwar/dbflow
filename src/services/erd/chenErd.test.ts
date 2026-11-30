import { describe, it, expect } from 'vitest';
import { buildChenDot, isJunction, isWeak, type ChenRelation } from './chenErd';
import { renderDot } from './renderDot';

const customer: ChenRelation = { name: 'Customer', attributes: ['id', 'name'], primaryKey: ['id'], foreignKeys: [] };
const order: ChenRelation = {
  name: 'Order', attributes: ['id', 'customer_id', 'date'], primaryKey: ['id'],
  foreignKeys: [{ attributes: ['customer_id'], references: 'Customer', referencedKey: ['id'] }],
};
const product: ChenRelation = { name: 'Product', attributes: ['sku', 'title'], primaryKey: ['sku'], foreignKeys: [] };
const line: ChenRelation = {
  name: 'OrderLine', attributes: ['order_id', 'sku', 'qty'], primaryKey: ['order_id', 'sku'],
  foreignKeys: [
    { attributes: ['order_id'], references: 'Order', referencedKey: ['id'] },
    { attributes: ['sku'], references: 'Product', referencedKey: ['sku'] },
  ],
};
const item: ChenRelation = {
  name: 'Item', attributes: ['order_id', 'n', 'note'], primaryKey: ['order_id', 'n'],
  foreignKeys: [{ attributes: ['order_id'], references: 'Order', referencedKey: ['id'] }],
};

describe('Chen ERD', () => {
  it('classifies junction and weak relations', async () => {
    expect(isJunction(line)).toBe(true);
    expect(isJunction(order)).toBe(false);
    expect(isWeak(item)).toBe(true);
    expect(isWeak(order)).toBe(false);
  });

  it('draws Elmasri & Navathe Chen: entities, diamonds with 1 / N, and a junction as one M:N diamond', async () => {
    const dot = await buildChenDot([customer, order, product, line]);
    expect(dot).toContain('label="CUSTOMER", shape=box');
    expect(dot).toContain('shape=diamond');
    expect(dot).toContain('taillabel="1"');
    expect(dot).toContain('taillabel="N"');
    expect(dot).toContain('taillabel="M"');
    expect(dot).not.toContain('label="ORDERLINE", shape=box'); // junction is not an entity
    expect(dot).toContain('label="ORDERLINE", shape=diamond');
    expect(dot).not.toMatch(/label="customer_id", shape=ellipse/); // FK columns are relationships, not attributes
    expect(dot).toContain('SIDES="B">id</TD>'); // key underlined below the text (keeps underscores visible)
    expect(dot).toContain('label="qty"'); // junction attribute hangs off the diamond
    expect(dot).not.toContain('fillcolor="#'); // black on white
  });

  it('weak entities get a double border, an identifying relationship and a dashed partial key', async () => {
    const dot = await buildChenDot([customer, order, item]);
    expect(dot.match(/peripheries=2/g)?.length).toBe(2);
    expect(dot).toContain('STYLE="dashed">n</TD>');
  });

  it('reads total participation from the rows: double lines', async () => {
    const c = { ...customer, rows: [{ id: 1, name: 'A' }] };
    const o = { ...order, rows: [{ id: 9, customer_id: 1, date: 'x' }] };
    // Every customer has an order: the CUSTOMER side of HAS is a double line.
    const parentSide = 'taillabel="1", len=1.6, color="black:invis:black"';
    expect(await buildChenDot([c, o])).toContain(parentSide);
    expect(await buildChenDot([customer, order])).not.toContain(parentSide); // no rows: partial, the weaker claim
  });

  it('can omit attributes', async () => {
    expect(await buildChenDot([customer, order], { attributes: false })).not.toContain('shape=ellipse');
  });

  it('escapes hostile names', async () => {
    const dot = await buildChenDot([{ name: 'a"b\\c\n<d>', attributes: ['x"y', '<script>'], primaryKey: ['<script>'], foreignKeys: [] }]);
    expect(dot).toContain('label="A\\"B\\\\C <D>"'); // quote and backslash escaped, newline flattened
    expect(dot).not.toContain('A"B');
    expect(dot).toContain('&lt;script&gt;');
    expect(dot).not.toContain('\n<d>');
  });

  it('renders to SVG with the bundled WebAssembly Graphviz', async () => {
    const svg = await renderDot(await buildChenDot([customer, order, product, line]));
    expect(svg).toContain('<svg');
    expect(svg).toContain('CUSTOMER');
    expect(svg).toContain('ORDERLINE');
  }, 30_000);
});
