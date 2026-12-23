// 示例页：把样本里的事件一条条交给时间线。这个文件是现成的，练习里不用改。
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { manualClock } from './clock.ts';
import type { AgentEvent } from './events.ts';
import type { RunTimeline, TimelineLog } from './model.ts';
import { origin, recordings, type Recording } from './recordings.ts';
import { emptyLog, receive, view } from './timeline.ts';
import { TimelinePanel } from './TimelinePanel.tsx';
import { useRefill } from './useRefill.ts';
import './styles.css';

type Logs = Readonly<Record<string, TimelineLog>>;

function runIdsOf(recording: Recording): string[] {
  return [recording.id, ...Object.values(recording.children ?? {})];
}

/** 每个任务各收各的事件，互不相干的日志不会变 */
function deliver(recording: Recording, logs: Logs, events: readonly AgentEvent[]): Logs {
  const next = { ...logs };
  for (const id of runIdsOf(recording)) next[id] = receive(next[id] ?? emptyLog(id), events);
  return next;
}

type SessionProps = { recording: Recording; onReload: () => void };

function Session({ recording, onReload }: SessionProps): ReactElement {
  const [count, setCount] = useState(recording.initialCount);
  const [delivered, setDelivered] = useState(recording.initialCount);
  const [logs, setLogs] = useState<Logs>(() =>
    deliver(recording, {}, recording.events.slice(0, recording.initialCount)),
  );
  const [clock] = useState(() => manualClock(timeOf(recording, recording.initialCount)));

  const runs = useMemo(() => {
    const views: Record<string, RunTimeline> = {};
    for (const [id, log] of Object.entries(logs)) views[id] = view(log);
    return views;
  }, [logs]);
  const childRuns = useMemo(() => {
    const children: Record<string, RunTimeline> = {};
    for (const [callId, id] of Object.entries(recording.children ?? {})) {
      const child = runs[id];
      if (child) children[callId] = child;
    }
    return children;
  }, [recording, runs]);
  const run = runs[recording.id];

  function receiveNext(size: number): void {
    const batch = recording.events.slice(count, count + size);
    setLogs(deliver(recording, logs, batch));
    setCount(count + batch.length);
    setDelivered(delivered + batch.length);
    clock.set(Math.max(clock.now(), timeOf(recording, count + batch.length)));
  }

  function resend(): void {
    setLogs(deliver(recording, logs, recording.events.slice(0, count)));
    setDelivered(delivered + count);
  }

  // region refill
  /** 相当于带着 Last-Event-ID 重连：服务端把 lastSeq 之后的都发一遍 */
  function refill(): void {
    const stored = recording.events.slice(0, count);
    const missed = stored.filter(({ run_id, seq }) => seq > (logs[run_id]?.run.lastSeq ?? 0));
    setLogs(deliver(recording, logs, missed));
    setDelivered(delivered + missed.length);
  }

  // 子任务的缺口也要补，所以把有缺口的任务都写进标识
  const gaps = Object.values(runs).filter((item) => item.gap);
  const broken = gaps.map((item) => `${item.runId}:${item.gap?.from}`).join();
  const lost = useRefill(broken || null, refill);
  // endregion refill

  return (
    <>
      <div className="controls" role="group" aria-label="样本事件控制">
        <button
          type="button"
          className="primary"
          onClick={() => receiveNext(1)}
          disabled={count === recording.events.length}
        >
          收下一条事件
        </button>
        {recording.events.length > 100 && (
          <button
            type="button"
            onClick={() => receiveNext(20)}
            disabled={count === recording.events.length}
          >
            收下 20 条
          </button>
        )}
        <button
          type="button"
          onClick={() => setCount(count + 1)}
          disabled={count >= recording.events.length - 1}
        >
          漏掉下一条
        </button>
        <button type="button" onClick={() => clock.set(clock.now() + 500)}>
          再等 500 ms
        </button>
        <button type="button" disabled={!count} onClick={resend}>
          从头补发一遍
        </button>
      </div>
      <p className="counts">
        进度 {count} / {recording.events.length} · 已交付 {delivered} 条
      </p>
      {run && (
        <TimelinePanel
          run={run}
          clock={clock}
          childRuns={childRuns}
          lost={lost}
          onReload={onReload}
        />
      )}
    </>
  );
}

function timeOf(recording: Recording, count: number): number {
  const event = recording.events[count - 1];
  return event ? Date.parse(event.at) : origin;
}

export function App(): ReactElement {
  const [selected, setSelected] = useState(recordings[0].id);
  const [visit, setVisit] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const recording = recordings.find((item) => item.id === selected) ?? recordings[0];

  return (
    <main className="workspace">
      <header className="work-header">
        <div>
          <p className="project">差旅制度核对</p>
          <h1>执行过程时间线</h1>
        </div>
        <span className="source">本地事件样本</span>
      </header>
      <div className="workspace-grid">
        <aside aria-label="任务列表" className="tasks">
          <h2>任务</h2>
          {recordings.map((item) => (
            <button
              type="button"
              key={item.id}
              className="task"
              aria-pressed={item.id === recording.id}
              onClick={() => {
                setSelected(item.id);
                setVisit(visit + 1);
              }}
            >
              <strong>{item.title}</strong>
              <small>{item.description}</small>
            </button>
          ))}
        </aside>
        <section className="trace" aria-label="选中任务">
          <div className="trace-header">
            <h2 ref={heading} tabIndex={-1}>
              {recording.title}
            </h2>
            <p>{recording.description}</p>
          </div>
          {/* 换任务（或重新点一次同一个任务）时从头开始：日志、折叠和滚动状态都属于这个任务 */}
          <Session
            key={`${recording.id}:${visit}`}
            recording={recording}
            onReload={() => {
              setVisit(visit + 1);
              // 点过的按钮马上消失，焦点先放到标题上
              heading.current?.focus();
            }}
          />
        </section>
      </div>
    </main>
  );
}
