// Light/dark theme: stored in localStorage, applied as <html data-theme>.
import { useEffect, useState } from 'react';
import { readPref, writePref } from './utils';

export type Theme = 'light' | 'dark';
const KEY = 'facet.theme';

export function getStoredTheme(): Theme {
  let fallback: Theme = 'light';
  try {
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) fallback = 'dark';
  } catch {
    /* no matchMedia */
  }
  return readPref<Theme>(KEY, ['light', 'dark'], fallback);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme): void {
  applyTheme(theme);
  writePref(KEY, theme);
  window.dispatchEvent(new CustomEvent('facet-theme', { detail: theme }));
}

/** Call once at startup so the stored theme applies before the first paint of the dashboard. */
export function applyStoredTheme(): void {
  applyTheme(getStoredTheme());
}

/** Current theme + setter; stays in sync across components via the `facet-theme` event. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setLocal] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme) || getStoredTheme());
  useEffect(() => {
    const on = (e: Event) => setLocal((e as CustomEvent<Theme>).detail);
    window.addEventListener('facet-theme', on);
    return () => window.removeEventListener('facet-theme', on);
  }, []);
  return [theme, setTheme];
}
