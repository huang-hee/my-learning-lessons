import { createRoot } from 'react-dom/client';
import { App } from './App';
import { DesktopWindow } from './DesktopWindow';
import { ErrorBoundary } from './ErrorBoundary';
import { readAdmissionToken } from './admission';
import { isDesktop } from './desktopBridge';

const token = readAdmissionToken(window.location, window.history);
const root = document.getElementById('root');

if (root === null) throw new Error('缺少工作台根节点。');

createRoot(root).render(
  <ErrorBoundary area="工作台">
    {isDesktop() ? <DesktopWindow /> : <App initialToken={token} />}
  </ErrorBoundary>,
);
