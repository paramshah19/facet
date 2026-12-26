import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import { App } from './app/App';
import { applyStoredTheme } from './dashboard/theme';
import './styles/tokens.css';

// Every page (dashboard, boards, editor) starts in the stored light/dark theme.
applyStoredTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
