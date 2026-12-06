import { useEffect, useState } from 'react';

export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'marion.theme';
const LIGHT = '(prefers-color-scheme: light)';

export function readTheme(): Theme {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch { return 'auto'; }
}

/** Resolves 'auto' against the OS and sets data-theme on <html>, which the CSS keys on. */
export function applyTheme(t: Theme) {
  const light = t === 'light' || (t === 'auto' && matchMedia(LIGHT).matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#ffffff' : '#1f1f21');
}

/** Tells every mounted useTheme (sidebar menu, settings) that the stored theme changed. */
const SYNC = 'marion-theme-change';

export function useTheme() {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const sync = () => setTheme(readTheme());
    window.addEventListener(SYNC, sync);
    return () => window.removeEventListener(SYNC, sync);
  }, []);
  useEffect(() => {
    applyTheme(theme);
    try { localStorage.setItem(KEY, theme); } catch { /* storage unavailable */ }
    window.dispatchEvent(new Event(SYNC));
    if (theme !== 'auto') return;
    const mq = matchMedia(LIGHT);
    const follow = () => applyTheme('auto');
    mq.addEventListener('change', follow);
    return () => mq.removeEventListener('change', follow);
  }, [theme]);
  return [theme, setTheme] as const;
}
