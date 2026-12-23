// region ui-imports
import { memo, useId, useState, type ReactElement, type ReactNode } from 'react';
import type { Clock } from './clock.ts';
import { JsonDetail } from './JsonDetail.tsx';
import { approvalLabels, runLabels, toolLabel } from './labels.ts';
import { Metrics, Scale } from './Metrics.tsx';
import { isTerminal, type RunTimeline, type ToolSpan } from './model.ts';
import { useTail } from './useTail.ts';
// endregion ui-imports

// region panel-props
type ChildRuns = Readonly<Record<string, RunTimeline>>;

export type TimelinePanelProps = {
  run: RunTimeline;
  clock: Clock;
  /** 工具调用另起了一个任务时，它的时间线；键是 call_id */
  childRuns?: ChildRuns;
  /** 任务或子任务的缺口补取了几次都没补上 */
  lost?: boolean;
  onReload?: () => void;
};
// endregion panel-props

// region disclosure
function Disclosure({
  label,
  metrics,
  children,
}: {
  label: string;
  metrics: ReactNode;
  children: (expanded: boolean) => ReactNode;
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
        <span id={`${id}-metrics`}>{metrics}</span>
      </button>
      <div id={id} hidden={!expanded}>
        {children(expanded)}
      </div>
    </>
  );
}
// endregion disclosure

// region approvals
type RowProps = {
  tool: ToolSpan;
  /** 只传用得到的起点。传整个 run 的话，来一条事件所有行都要重新渲染 */
  runStartedAtMs: number | null;
  clock: Clock;
};

function Approvals({ tool, runStartedAtMs, clock }: RowProps): ReactElement | null {
  if (tool.approvals.length === 0) return null;
  return (
    <ol className="branch" aria-label="确认记录">
      {tool.approvals.map((approval) => (
        <li key={approval.seq} className="row">
          <span>人工确认</span>
          <Metrics
            span={approval}
            label={approvalLabels[approval.status]}
            runStartedAtMs={runStartedAtMs}
            clock={clock}
          />
        </li>
      ))}
    </ol>
  );
}
// endregion approvals

// region tool-row
const NO_CHILDREN: ChildRuns = {};

const ToolRow = memo(function ToolRow({
  child,
  childRuns,
  ...row
}: RowProps & { child: RunTimeline | undefined; childRuns: ChildRuns }): ReactElement {
  const { tool, runStartedAtMs, clock } = row;
  const metrics = (
    <Metrics span={tool} label={toolLabel(tool)} runStartedAtMs={runStartedAtMs} clock={clock} />
  );
  return (
    <Disclosure label={tool.name || '未命名工具'} metrics={metrics}>
      {(expanded) => (
        <>
          {expanded && <JsonDetail label="参数" value={tool.arguments ?? tool.rawArguments} />}
          <Approvals {...row} />
          {child && (
            <RunBody label="子任务" run={child} childRuns={childRuns} clock={clock} start={0} />
          )}
          {expanded && tool.result && <JsonDetail label="结果" value={tool.result} />}
          {tool.error && <p className="detail">{tool.error.message}</p>}
        </>
      )}
    </Disclosure>
  );
});
// endregion tool-row

// region tool-list
type BodyProps = { run: RunTimeline; clock: Clock; childRuns: ChildRuns; start: number };

function ToolList({ run, childRuns, clock, start }: BodyProps): ReactElement {
  const total = run.tools.length;
  if (total === 0) return <p className="empty">没有工具调用</p>;
  return (
    <ol className="branch" aria-label="工具调用">
      {run.tools.slice(start).map((tool, index) => {
        const child = childRuns[tool.callId];
        return (
          <li key={tool.callId} aria-setsize={total} aria-posinset={start + index + 1}>
            <ToolRow
              tool={tool}
              runStartedAtMs={run.startedAtMs}
              child={child}
              // 没有子任务的行拿到的始终是同一个空对象，别的行变了不影响它
              childRuns={child ? childRuns : NO_CHILDREN}
              clock={clock}
            />
          </li>
        );
      })}
    </ol>
  );
}
// endregion tool-list

// region run-body
/** 一个任务的一层：根任务和子任务用同一个组件 */
function RunBody({ label, ...props }: BodyProps & { label: string }): ReactElement {
  const { run, clock } = props;
  const metrics = (
    <Metrics
      span={run}
      label={runLabels[run.status]}
      runStartedAtMs={run.startedAtMs}
      clock={clock}
    />
  );
  return (
    <Scale run={run} clock={clock}>
      <Disclosure label={label} metrics={metrics}>
        {() => (
          <>
            {run.output && <p className="detail">{run.output}</p>}
            {run.error && <p className="detail">{run.error.message}</p>}
            <ToolList {...props} />
          </>
        )}
      </Disclosure>
    </Scale>
  );
}
// endregion run-body

// region announcement
/** 读屏要播报的话：只有记录缺失、要人处理和任务结束时才变，普通的工具事件不打断用户 */
function announcement(run: RunTimeline, missing: string, lost: boolean): string {
  const gap = lost ? '有记录缺失，后面的过程无法还原' : '记录不完整，正在补取';
  const waiting = run.tools.filter((tool) => tool.status === 'waiting_approval');
  const state = isTerminal(run.status) ? `任务${runLabels[run.status]}` : '';
  const asking = `等待确认：${waiting.map((tool) => tool.name).join('、')}`;
  return [missing && gap, waiting.length > 0 ? asking : state].filter(Boolean).join('。');
}
// endregion announcement

// region gaps
/** 任务和它的子任务各缺了哪几条，没有缺时是空字符串 */
function missingRecords(run: RunTimeline, childRuns: ChildRuns): string {
  const tools = [run, ...Object.values(childRuns)].flatMap((item) => item.tools);
  const describe = ({ gap }: RunTimeline, owner: string) => {
    if (!gap) return [];
    const range = gap.from === gap.to ? gap.from : `${gap.from}～${gap.to}`;
    return [`${owner}第 ${range} 条记录`];
  };
  const children = Object.entries(childRuns).flatMap(([callId, child]) => {
    const name = tools.find((tool) => tool.callId === callId)?.name;
    return describe(child, name ? `${name} 子任务的` : '子任务的');
  });
  return [...describe(run, ''), ...children].join('、');
}

type GapProps = Pick<TimelinePanelProps, 'lost' | 'onReload'> & { missing: string };

function GapNotice({ missing, lost, onReload }: GapProps): ReactElement | null {
  if (!missing) return null;
  if (!lost) {
    return <p className="notice">{missing}还没收到，正在补取，后面的记录先不显示。</p>;
  }
  return (
    <div className="notice">
      <p>{missing}补取了几次都没拿到，后面的过程无法还原。</p>
      <button type="button" onClick={onReload}>
        重新载入
      </button>
    </div>
  );
}
// endregion gaps

// region illegal-events
function IllegalEvents({ events }: { events: RunTimeline['illegalEvents'] }): ReactElement | null {
  if (events.length === 0) return null;
  return (
    <details className="notice">
      <summary>有 {events.length} 条事件没有采用</summary>
      <ul>
        {events.map((event) => (
          <li key={event.seq}>
            第 {event.seq} 条 <code>{event.type}</code>，到达时任务状态是
            {runLabels[event.status]}
          </li>
        ))}
      </ul>
    </details>
  );
}
// endregion illegal-events

// region timeline-panel
export function TimelinePanel(props: TimelinePanelProps): ReactElement {
  const { run, clock, childRuns = NO_CHILDREN, lost = false, onReload } = props;
  const { boxRef, start, newCount, ...tail } = useTail(run.tools.length);
  const missing = missingRecords(run, childRuns);
  return (
    <>
      <p role="status" className="visually-hidden">
        {announcement(run, missing, lost)}
      </p>
      <GapNotice missing={missing} lost={lost} onReload={onReload} />
      {/* 能滚动的区域要能用键盘聚焦，方向键才滚得动它 */}
      <section
        ref={boxRef}
        className="timeline"
        aria-label="执行记录"
        tabIndex={0}
        onScroll={tail.onScroll}
      >
        {start > 0 && (
          <button type="button" className="more" onClick={tail.showEarlier}>
            显示更早的记录（还有 {start} 条）
          </button>
        )}
        <RunBody label="任务执行" run={run} clock={clock} childRuns={childRuns} start={start} />
      </section>
      {newCount > 0 && (
        <button type="button" className="more" onClick={tail.toEnd}>
          有 {newCount} 条新记录，回到最新
        </button>
      )}
      <IllegalEvents events={run.illegalEvents} />
    </>
  );
}
// endregion timeline-panel
