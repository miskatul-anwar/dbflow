import { beforeAll, describe, it, expect } from 'vitest';
import { buildBarkerDot, buildCrowDot, buildUmlDot, optionalColumns, type BoxRelation } from './boxNotations';
import { renderDot } from './renderDot';

const customer: BoxRelation = {
  name: 'Customer', attributes: ['id', 'name', 'fax'], primaryKey: ['id'], foreignKeys: [],
  rows: [{ id: 1, name: 'A', fax: '' }, { id: 2, name: 'B', fax: '123' }],
  metadata: { attributeTypes: { id: 'integer', name: 'string', fax: 'string' } },
};
const order: BoxRelation = {
  name: 'Order', attributes: ['id', 'customer_id', 'date'], primaryKey: ['id'],
  foreignKeys: [{ attributes: ['customer_id'], references: 'Customer', referencedKey: ['id'] }],
  rows: [{ id: 1, customer_id: 1, date: 'x' }, { id: 2, customer_id: '', date: 'y' }],
};
const line: BoxRelation = {
  name: 'Line', attributes: ['order_id', 'n'], primaryKey: ['order_id', 'n'],
  foreignKeys: [{ attributes: ['order_id'], references: 'Order', referencedKey: ['id'] }],
};
const rels = [customer, order, line];

describe('optionality', () => {
  it('finds columns with empty values', async () => {
    expect([...optionalColumns(customer)]).toEqual(['fax']);
    expect([...optionalColumns(order)]).toEqual(['customer_id']);
  });
});

describe('Barker notation', () => {
  let dot = '';
  beforeAll(async () => {
    dot = await buildBarkerDot(rels);
  });
  it('marks # identifiers, * mandatory and o optional attributes and hides foreign-key columns', async () => {
    expect(dot).toContain('>#</TD><TD ALIGN="LEFT">id</TD>');
    expect(dot).toContain('>o</TD><TD ALIGN="LEFT">fax</TD>');
    expect(dot).toContain('>*</TD><TD ALIGN="LEFT">name</TD>');
    expect(dot).not.toContain('>customer_id</TD>');
    expect(dot).toContain('>CUSTOMER</TD>');
  });
  it('splits each line into must / may halves, crow\'s foot at the many end, bar for identifying ones', async () => {
    expect(dot).toMatch(/arrowtail=crow, weight=8, style=dashed/); // an order may lack a customer (empty customer_id)
    expect(dot).toContain('arrowtail=crowtee'); // Line's identifier includes its relationship to Order
  });
  it('escapes hostile names', async () => {
    const d = await buildBarkerDot([{ name: '<b>x"', attributes: ['<script>'], primaryKey: ['<script>'], foreignKeys: [] }]);
    expect(d).toContain('&lt;B&gt;');
    expect(d).not.toContain('<script>');
  });
});

describe('Crow\'s foot notation', () => {
  let dot = '';
  beforeAll(async () => {
    dot = await buildCrowDot(rels);
  });
  it('uses Information Engineering end symbols and solid / dashed lines', async () => {
    expect(dot).toContain('arrowtail=teeodot'); // zero or one customer per order (optional FK)
    expect(dot).toMatch(/arrowhead=crow(odot|tee)/); // many orders per customer
    expect(dot).toContain('style=dashed'); // Order -> Customer is non-identifying
    expect(dot).toContain('style=solid'); // Line -> Order is identifying
    expect(dot).toContain('>PK</TD>');
    expect(dot).toContain('>FK</TD>');
  });
});

describe('UML notation', () => {
  let dot = '';
  beforeAll(async () => {
    dot = await buildUmlDot(rels);
  });
  it('lists name : type {PK} / {FK} with Connolly & Begg multiplicities', async () => {
    expect(dot).toContain('id : integer {PK}');
    expect(dot).toContain('{FK}');
    expect(dot).toContain('taillabel="0..1"'); // optional foreign key
    expect(dot).toMatch(/headlabel="[01]\.\.\*"/);
    expect(dot).not.toContain('+ '); // no programming visibility markers in a data model
  });
  it('can hide attributes', async () => {
    expect(await buildUmlDot(rels, { attributes: false })).not.toContain('PK');
  });
});

describe('all notations render with the bundled Graphviz', () => {
  it('produces SVG for Barker, crow\'s foot and UML', async () => {
    for (const dot of await Promise.all([buildBarkerDot(rels), buildCrowDot(rels), buildUmlDot(rels)])) {
      const svg = await renderDot(dot, 'dot');
      expect(svg).toContain('<svg');
      expect(svg).toContain('Customer'.toUpperCase().slice(0, 1));
    }
  }, 30_000);
});
