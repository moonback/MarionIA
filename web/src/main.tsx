import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';
import { applyTheme, readTheme } from './hooks/useTheme.ts';

applyTheme(readTheme()); // before first paint: no dark flash in light mode
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
