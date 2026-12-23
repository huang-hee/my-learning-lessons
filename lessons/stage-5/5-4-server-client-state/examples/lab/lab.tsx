import { useState, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../solution/src/workbench.css';
import { requestLog } from './api.ts';
import * as patterns from './patterns.tsx';

const demos: [string, () => ReactElement][] = [
  ['依赖查询', patterns.Dependent],
  ['并行查询', patterns.Parallel],
  ['分页', patterns.Paginated],
  ['无限列表', patterns.Infinite],
  ['取消', patterns.Search],
  ['重试', patterns.Retry],
  ['Suspense', patterns.WithSuspense],
];

function Lab(): ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const lines = useSyncExternalStore(requestLog.subscribe, requestLog.read);
  const Demo = demos.find(([name]) => name === open)?.[1];
  return (
    <main className="workbench">
      <h1>查询写法实验页</h1>
      <div className="list-filters" role="group" aria-label="写法">
        {demos.map(([name]) => (
          <button key={name} aria-pressed={open === name} onClick={() => setOpen(name)}>
            {name}
          </button>
        ))}
      </div>
      <section className="detail" aria-label="演示">
        {Demo ? <Demo key={open} /> : <p>选一种写法，下面会列出它发的请求。</p>}
      </section>
      <section className="log" aria-labelledby="log-title">
        <h2 id="log-title">请求记录</h2>
        <ol>
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ol>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <Lab />
  </QueryClientProvider>,
);
