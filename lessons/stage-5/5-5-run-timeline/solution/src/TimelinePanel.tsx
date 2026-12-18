// region ui-import
import { useId, useState, type ReactElement, type ReactNode } from 'react';
// endregion ui-import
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

// region disclosure
function Disclosure({
  label,
  span,
  children,
}: {
  label: string;
  span: Span & { status: keyof typeof labels };
  children: ReactNode;
}): ReactElement {
  const [expanded, setExpanded] = useState(true);
  const id = useId();
  return (
    <>
      <button
        type="button"
        className="row disclosure"
        aria-label={label}
        aria-expanded={expanded}
        aria-controls={id}
        aria-describedby={`${id}-metrics`}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="row-title">
          <span className="chevron" aria-hidden="true">
            {expanded ? '▾' : '▸'}
          </span>
          {label}
        </span>
        <span id={`${id}-metrics`}>
          <Metrics span={span} />
        </span>
      </button>
      <div id={id} hidden={!expanded}>
        {children}
      </div>
    </>
  );
}
// endregion disclosure

// region tool-row
function ToolRow({ tool }: { tool: RunTimeline['tools'][number] }): ReactElement {
  const label = tool.name || '未命名工具';
  if (tool.approvals.length === 0 && tool.detail === null) {
    return (
      <div className="row">
        <span>{label}</span>
        <Metrics span={tool} />
      </div>
    );
  }
  return (
    <Disclosure label={label} span={tool}>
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
    </Disclosure>
  );
}
// endregion tool-row

// region timeline-panel
export function TimelinePanel({ run }: { run: RunTimeline }): ReactElement {
  return (
    <section className="timeline" aria-label="执行记录">
      <Disclosure label="任务执行" span={run}>
        {run.detail && <p className="detail">{run.detail}</p>}
        {run.tools.length === 0 && <p className="empty">没有工具调用</p>}
        {run.tools.length > 0 && (
          <ol className="branch">
            {run.tools.map((tool) => (
              <li key={tool.id}>
                <ToolRow tool={tool} />
              </li>
            ))}
          </ol>
        )}
      </Disclosure>
    </section>
  );
}
// endregion timeline-panel
