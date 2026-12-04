// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SettingsPage from './SettingsPage';
import { WorkspaceTabBar } from './workflow/WorkspaceTabBar';
import { _resetSettingsCacheForTests, loadAppSettings } from '../services/appSettings';

beforeEach(() => {
  localStorage.clear();
  _resetSettingsCacheForTests();
});

afterEach(() => {
  cleanup();
});

describe('Workspace-agnostic Settings page and top-right gear button', () => {
  it('renders the top-right Settings gear button in WorkspaceTabBar and invokes onOpenSettings', () => {
    const onOpenSettings = vi.fn();
    render(
      <WorkspaceTabBar
        tabs={[{ id: 't1', title: 'Orders', color: null, autoTitle: false }]}
        activeId="t1"
        status={{}}
        onSelect={vi.fn()}
        onAdd={vi.fn()}
        onClose={vi.fn()}
        onRename={vi.fn()}
        onColor={vi.fn()}
        onOpenSettings={onOpenSettings}
        settingsOpen={false}
      />,
    );
    const gear = screen.getByRole('button', { name: 'Settings' });
    expect(gear).toBeTruthy();
    fireEvent.click(gear);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('switches categories, filters via search, applies presets, and returns via Back', () => {
    const onBack = vi.fn();
    render(<SettingsPage onBack={onBack} />);

    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();

    // Apply Researcher preset
    fireEvent.click(screen.getByRole('button', { name: 'Researcher' }));
    expect(loadAppSettings().deterministicFdBudget).toBe(true);
    expect(loadAppSettings().fdSampleSize).toBe(0);

    // Search for SQL dialect setting
    const search = screen.getByRole('searchbox', { name: /Search settings/i });
    fireEvent.change(search, { target: { value: 'postgresql' } });
    expect(screen.getByLabelText(/Default SQL dialect/i)).toBeTruthy();

    // Change SQL dialect through the dropdown
    const dialect = screen.getByRole('combobox', { name: /Default SQL dialect/i });
    fireEvent.keyDown(dialect, { key: 'Enter' });
    fireEvent.click(screen.getByRole('option', { name: 'PostgreSQL' }));
    expect(loadAppSettings().sqlDialect).toBe('postgresql');

    // Navigate back
    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
