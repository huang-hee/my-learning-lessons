import { Profiler, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PerfPanel } from './perf/PerfPanel.tsx';
import { recordCommit } from './perf/perfStore.ts';
import { SessionPage } from './SessionPage.tsx';
import { createSessions } from './sessions.ts';
import './styles.css';

// 3000 个会话：数量够大，多余的渲染才在面板和性能面板里看得出来
const sessions = createSessions(3000);

// region profiler
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Profiler id="SessionPage" onRender={recordCommit}>
      <SessionPage initialSessions={sessions} />
    </Profiler>
  </StrictMode>,
);
// endregion profiler

// 面板放在另一个 React 根里：它自己的渲染不算进被测的这棵树
createRoot(document.getElementById('perf')!).render(<PerfPanel />);
