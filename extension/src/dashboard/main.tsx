import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { readAppState } from '../hooks/useAppState.ts';
import { applyTheme } from '../hooks/useTheme.ts';
import { App } from './App.tsx';

// Read state and apply the theme before the first paint, so there's no flash of the wrong theme.
const initial = await readAppState();
applyTheme(initial.settings.theme);
document.title = 'TubeFlow';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App initial={initial} />
  </StrictMode>,
);
