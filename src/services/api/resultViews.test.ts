import { describe, expect, it } from 'vitest';
import { engine } from '../../engine';
import { loadResultViews } from './resultViews';

// The browser build's stand-in backend (WebAssembly engine) serves these calls; the Tauri backend runs the same
// dbe2-core functions.
describe('result views come from the engine', () => {
  const result = { success: true, relations: [{ name: 'Customer', attributes: ['id'], primaryKey: ['id'] }] };

  it('serves a kept result by its id', async () => {
    const id = engine<string>('result.register', result);
    const views = await loadResultViews({ ...result, resultId: id });
    expect(views.erdRelations[0].name).toBe('Customer');
  });

  it('hands back a result the engine no longer has (e.g. restored after a restart)', async () => {
    const views = await loadResultViews({ ...result, resultId: 'r0-from-an-earlier-run' });
    expect(views.erdRelations[0].name).toBe('Customer');
  });

  it('works for a result without an id', async () => {
    expect((await loadResultViews(result)).relationData[0].name).toBe('Customer');
  });
});
