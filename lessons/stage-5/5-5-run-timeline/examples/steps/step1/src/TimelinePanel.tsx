import type { ReactElement } from 'react';
import type { RunTimeline, Span } from './model.ts';

const labels = {
  queued: '等待开始',
  running: '执行中',
  waiting: '等待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  approved: '已同意',
  rejected: '已拒绝',
} as const;

function Metrics({ span }: { span: Span & { status: keyof typeof labels } }): ReactElement {
  return (
    <span className="metrics">
      <span className="elapsed">{span.durationMs === null ? '—' : `${span.durationMs} ms`}</span>
      <span className="status" data-state={span.status}>
        {labels[span.status]}
      </span>
    </span>
  );
}

export function TimelinePanel({ run }: { run: RunTimeline }): ReactElement {
  return (
    <section className="timeline" aria-label="执行记录">
      <div className="row">
        <span>任务执行</span>
        <Metrics span={run} />
      </div>
      {run.detail && <p className="detail">{run.detail}</p>}
      {run.tools.length === 0 && <p className="empty">没有工具调用</p>}
      <ol className="branch">
        {run.tools.map((tool) => (
          <li key={tool.id}>
            <div className="row">
              <span>{tool.name || '未命名工具'}</span>
              <Metrics span={tool} />
            </div>
            {tool.detail && <p className="detail">{tool.detail}</p>}
            {tool.approvals.length > 0 && (
              <ol className="branch" aria-label="确认记录">
                {tool.approvals.map((approval) => (
                  <li key={approval.id} className="row">
                    <span>人工确认</span>
                    <Metrics span={approval} />
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
