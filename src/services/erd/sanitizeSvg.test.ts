// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeSvg } from './sanitizeSvg';

describe('sanitizeSvg', () => {
  it('preserves Graphviz SVG geometry and text labels', () => {
    const gv = `<svg width="200pt" height="100pt" viewBox="0 0 200 100"><g class="node"><polygon points="0,0 10,0 10,10"/><text x="5" y="5">orders</text></g></svg>`;
    const clean = sanitizeSvg(gv);
    expect(clean).toContain('<svg');
    expect(clean).toContain('<polygon');
    expect(clean).toContain('orders');
  });

  it('preserves Mermaid foreignObject labels and embedded style rules', () => {
    const mmd = `<svg viewBox="0 0 100 100"><style>.label{fill:#111}</style><g><foreignObject width="80" height="24"><div xmlns="http://www.w3.org/1999/xhtml"><span>customer_id</span></div></foreignObject></g></svg>`;
    const clean = sanitizeSvg(mmd);
    expect(clean).toContain('<foreignObject');
    expect(clean).toContain('customer_id');
    expect(clean).toContain('<style>');
  });

  it('strips scripts, inline event handlers, and javascript: links', () => {
    const hostile = `<svg onload="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)"><text onclick="alert(4)">safe</text></a><foreignObject><img src="x" onerror="alert(5)"/></foreignObject></svg>`;
    const clean = sanitizeSvg(hostile);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/on(load|click|error)=/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toContain('safe');
  });

  it('returns empty string for empty input', () => {
    expect(sanitizeSvg('')).toBe('');
  });
});
