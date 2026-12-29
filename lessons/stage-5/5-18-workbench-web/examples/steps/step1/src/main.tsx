import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { rootOptions } from './monitoring.ts';

createRoot(document.getElementById('root')!, rootOptions()).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
