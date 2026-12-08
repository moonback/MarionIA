import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';
import { applyTheme, readTheme } from './hooks/useTheme.ts';

applyTheme(readTheme()); // before first paint: no dark flash in light mode

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.error('Échec de l’enregistrement du service worker MarionIA', error);
    });
  });
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
