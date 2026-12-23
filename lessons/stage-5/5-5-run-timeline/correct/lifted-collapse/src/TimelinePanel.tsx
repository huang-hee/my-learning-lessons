import { memo, useReducer, type Dispatch, type ReactElement } from 'react';
import type { Clock } from './clock.ts';
import { JsonDetail } from './JsonDetail.tsx';
import { approvalLabels, runLabels, toolLabel } from './labels.ts';
import { Metrics, Scale } from './Metrics.tsx';
import type { RunTimeline, ToolSpan } from './model.ts';
import { useTail } from './useTail.ts';

export type TimelinePanelProps = {
  run: RunTimeline;
  clock: Clock;
  childRuns?: Readonly<Record<string, RunTimeline>>;
  lost?: boolean;
  onReload?: () => void;
};

type Shared = {
  clock: Clock;
  childRuns: Readonly<Record<string, RunTimeline>>;
  collapsed: ReadonlySet<string>;
  toggle: Dispatch<string>;
};

/** 折叠了哪些行：键是「任务/调用」 */
function toggleRow(collapsed: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(collapsed);
  if (!next.delete(key)) next.add(key);
  return next;
}

function Header(props: {
  id: string;
  name: string;
  open: boolean;
  onToggle: () => void;
  children: ReactElement;
}) {
  return (
    <button
      type="button"
      className="row disclosure"
      aria-expanded={props.open}
      aria-controls={props.id}
      aria-label={props.name}
      onClick={props.onToggle}
    >
      <span className="row-title">{props.name}</span>
      {props.children}
    </button>
  );
}

function Tree({
  run,
  title,
  start = 0,
  shared,
}: {
  run: RunTimeline;
  title: string;
  start?: number;
  shared: Shared;
}) {
  const { clock, childRuns, collapsed, toggle } = shared;
  const rootOpen = !collapsed.has(run.runId);
  const tools = run.tools.filter((_, index) => index >= start);
  return (
    <Scale run={run} clock={clock}>
      <Header
        id={`body-${run.runId}`}
        name={title}
        open={rootOpen}
        onToggle={() => toggle(run.runId)}
      >
        <Metrics
          span={run}
          label={runLabels[run.status]}
          runStartedAtMs={run.startedAtMs}
          clock={clock}
        />
      </Header>
      <div id={`body-${run.runId}`} hidden={!rootOpen}>
        <p className="detail">{run.output ?? run.error?.message}</p>
        <ul className="branch">
          {tools.map((tool) => {
            const key = `${run.runId}/${tool.callId}`;
            const child = childRuns[tool.callId];
            return (
              <li key={key}>
                <Row
                  id={key}
                  tool={tool}
                  startedAtMs={run.startedAtMs}
                  open={!collapsed.has(key)}
                  clock={clock}
                  toggle={toggle}
                  child={child}
                  // 折叠状态变了只有带子任务的行需要知道
                  shared={child ? shared : null}
                />
              </li>
            );
          })}
        </ul>
      </div>
    </Scale>
  );
}

const Row = memo(function Row(props: {
  id: string;
  tool: ToolSpan;
  startedAtMs: number | null;
  open: boolean;
  clock: Clock;
  toggle: Dispatch<string>;
  child: RunTimeline | undefined;
  shared: Shared | null;
}) {
  const { id, tool, open, clock, child, shared } = props;
  const common = { clock, runStartedAtMs: props.startedAtMs };
  return (
    <>
      <Header id={`body-${id}`} name={tool.name} open={open} onToggle={() => props.toggle(id)}>
        <Metrics span={tool} label={toolLabel(tool)} {...common} />
      </Header>
      <div id={`body-${id}`} hidden={!open}>
        <JsonDetail label="参数" value={tool.arguments} />
        <ul className="branch" aria-label="确认记录" hidden={tool.approvals.length === 0}>
          {tool.approvals.map((approval) => (
            <li className="row" key={approval.seq}>
              人工确认
              <Metrics span={approval} label={approvalLabels[approval.status]} {...common} />
            </li>
          ))}
        </ul>
        {child && shared ? <Tree run={child} title="子任务" shared={shared} /> : null}
      </div>
    </>
  );
});

function speech({ status, tools }: RunTimeline, broken: RunTimeline[], lost: boolean): string {
  const gaps = broken.map(({ gap }) => `第 ${gap?.from} 条到第 ${gap?.to} 条记录`).join('，');
  if (gaps) return lost ? `${gaps}缺失，无法还原` : `缺${gaps}，正在补齐`;
  const asking = tools.find((tool) => tool.status === 'waiting_approval');
  if (asking) return `${asking.name} 等待确认`;
  return ['completed', 'failed', 'cancelled'].includes(status) ? runLabels[status] : '';
}

const NONE: Readonly<Record<string, RunTimeline>> = {};

export function TimelinePanel(props: TimelinePanelProps): ReactElement {
  const { run, clock, childRuns = NONE, lost = false, onReload } = props;
  const [collapsed, toggle] = useReducer(toggleRow, new Set<string>());
  const { boxRef, ...tail } = useTail(run.tools.length);
  const broken = [run, ...Object.values(childRuns)].filter((item) => item.gap);
  const message = speech(run, broken, lost);
  return (
    <div>
      <output className="notice" hidden={message === ''}>
        {message}
      </output>
      {broken.length > 0 && lost ? (
        <button type="button" onClick={onReload}>
          重新载入
        </button>
      ) : null}
      <section
        aria-label="执行记录"
        className="timeline"
        tabIndex={0}
        ref={boxRef}
        onScroll={tail.onScroll}
      >
        {tail.start === 0 ? null : (
          <button type="button" onClick={tail.showEarlier}>
            更早的 {tail.start} 条
          </button>
        )}
        <Tree
          run={run}
          title="任务执行"
          start={tail.start}
          shared={{ clock, childRuns, collapsed, toggle }}
        />
      </section>
      {tail.newCount === 0 ? null : (
        <button type="button" onClick={tail.toEnd}>
          {tail.newCount} 条新记录
        </button>
      )}
      {run.illegalEvents.map((event) => (
        <p key={event.seq}>
          没有采用：第 {event.seq} 条 {event.type}
        </p>
      ))}
    </div>
  );
}
