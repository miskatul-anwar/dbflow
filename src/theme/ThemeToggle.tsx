import { useEffect } from 'react';
import { Moon, Sun } from 'lucide-react';
import { IconButton } from '@/components/ui/button';
import { TOGGLE_THEME_EVENT } from '@/services/menuEvents';
import { useTheme } from './theme';

/** One button for both pages: shows the theme you would switch to. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  // The macOS menu bar's "Toggle Dark Mode" goes through this switch, which owns the theme state.
  useEffect(() => {
    window.addEventListener(TOGGLE_THEME_EVENT, toggle);
    return () => window.removeEventListener(TOGGLE_THEME_EVENT, toggle);
  }, [toggle]);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <IconButton
      label={`Switch to ${next} mode`}
      icon={next === 'dark' ? <Moon /> : <Sun />}
      variant="ghost"
      onClick={toggle}
      aria-pressed={theme === 'dark'}
    />
  );
}
