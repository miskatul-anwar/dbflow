// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ErdSection } from './ErdSection';
import type { BoxRelation } from '../../services/erd/boxNotations';

// ResizeObserver polyfill for React Flow in jsdom
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

const STANDALONE: BoxRelation[] = [
  {
    name: 'cameras',
    attributes: ['camera_model', 'brand'],
    primaryKey: ['camera_model'],
    foreignKeys: [],
    metadata: { rowCount: 12, attributeTypes: { camera_model: 'string', brand: 'string' } },
  },
];

const CONNECTED: BoxRelation[] = [
  {
    name: 'customers',
    attributes: ['customer_id', 'name'],
    primaryKey: ['customer_id'],
    foreignKeys: [],
    metadata: { rowCount: 5, attributeTypes: { customer_id: 'integer', name: 'string' } },
  },
  {
    name: 'orders',
    attributes: ['order_id', 'customer_id'],
    primaryKey: ['order_id'],
    foreignKeys: [{ attributes: ['customer_id'], references: 'customers', referencedKey: ['customer_id'] }],
    metadata: { rowCount: 10, attributeTypes: { order_id: 'integer', customer_id: 'integer' } },
  },
];

describe('ErdSection interactive React renderer', () => {
  it('shows a clean standalone banner when tables have no foreign keys to connect', async () => {
    render(<ErdSection relations={STANDALONE} />);
    await waitFor(() => {
      expect(screen.getByText(/Standalone schema — nothing to connect/i)).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /Download/i })).toBeTruthy();
  });

  it('switches notations and opens the unified Download menu with SVG, PNG, HTML, and source formats', async () => {
    render(<ErdSection relations={CONNECTED} />);

    await waitFor(() => {
      expect(screen.getByRole('region', { name: /Interactive Crow's foot ER diagram/i })).toBeTruthy();
    });
    expect(screen.queryByText(/Standalone schema — nothing to connect/i)).toBeNull();

    // Switch to Chen notation
    fireEvent.click(screen.getByRole('button', { name: 'Chen' }));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: /Interactive Chen ER diagram/i })).toBeTruthy();
    });

    // Open unified Download dropdown
    const downloadBtn = screen.getByRole('button', { name: /Download/i });
    fireEvent.keyDown(downloadBtn, { key: 'ArrowDown' });

    await waitFor(() => {
      expect(screen.getByText(/SVG \(Print \/ Paper B&W\)/i)).toBeTruthy();
      expect(screen.getByText(/PNG Image/i)).toBeTruthy();
      expect(screen.getByText(/Interactive HTML Viewer/i)).toBeTruthy();
      expect(screen.getByText(/Mermaid Source/i)).toBeTruthy();
      expect(screen.getByText(/DBML Source/i)).toBeTruthy();
      expect(screen.getByText(/Schema & Layout/i)).toBeTruthy();
      expect(screen.getByText(/SQL DDL/i)).toBeTruthy();
      expect(screen.getByText(/Graphviz DOT/i)).toBeTruthy();
    });
  });
});
