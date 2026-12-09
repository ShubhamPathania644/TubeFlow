import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { readAppState } from '../hooks/useAppState.ts';
import { applyTheme } from '../hooks/useTheme.ts';
import { Popup } from './Popup.tsx';

const initial = await readAppState();
applyTheme(initial.settings.theme);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup initial={initial} />
  </StrictMode>,
);
