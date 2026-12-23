// 把一次运行导出成单独的网页文件。这个文件是现成的，练习里不用改。
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunTimeline } from '../projection/model.ts';

// region report
function Report({ run }: { run: RunTimeline }) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charSet="utf-8" />
        <title>{`运行记录 ${run.runId}`}</title>
      </head>
      <body>
        <h1>运行记录 {run.runId}</h1>
        <ol>
          {run.tools.map((step) => (
            <li key={step.callId}>
              {step.name} {JSON.stringify(step.arguments)}
            </li>
          ))}
        </ol>
      </body>
    </html>
  );
}

export function exportReport(run: RunTimeline): string {
  return `<!doctype html>${renderToStaticMarkup(<Report run={run} />)}`;
}
// endregion report
