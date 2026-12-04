// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { currentTheme, initTheme } from './theme';
import SettingsPage from '../components/SettingsPage';
import { _resetSettingsCacheForTests } from '../services/appSettings';

function mockSystem(dark: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: dark && q.includes('dark'), addEventListener: () => {}, removeEventListener: () => {} }));
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  _resetSettingsCacheForTests();
  delete document.documentElement.dataset.theme;
  mockSystem(false);
});

describe('theme', () => {
  it('follows the system until the user chooses', () => {
    mockSystem(true);
    expect(initTheme()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('a stored choice wins over the system', () => {
    mockSystem(true);
    localStorage.setItem('dbe2.theme', 'light');
    expect(currentTheme()).toBe('light');
  });

  it('ignores a corrupt stored value', () => {
    localStorage.setItem('dbe2.theme', 'purple');
    expect(currentTheme()).toBe('light');
  });

  it('the Settings theme control switches, applies and remembers the theme', () => {
    initTheme();
    render(<SettingsPage onBack={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('dbe2.theme')).toBe('dark');
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    fireEvent.click(screen.getByRole('radio', { name: 'System' }));
    expect(localStorage.getItem('dbe2.theme')).toBeNull();
  });

  it('still works when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    initTheme();
    render(<SettingsPage onBack={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    vi.restoreAllMocks();
  });
});
