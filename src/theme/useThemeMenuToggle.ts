import { useEffect } from 'react';
import { TOGGLE_THEME_EVENT } from '@/services/menuEvents';
import { useTheme } from './theme';

/**
 * The macOS menu bar's "Toggle Dark Mode" flips between light and dark. The theme is otherwise chosen in Settings →
 * Appearance; this hook is mounted once at the app root so the menu item works from every page.
 */
export function useThemeMenuToggle(): void {
  const { toggle } = useTheme();
  useEffect(() => {
    window.addEventListener(TOGGLE_THEME_EVENT, toggle);
    return () => window.removeEventListener(TOGGLE_THEME_EVENT, toggle);
  }, [toggle]);
}
