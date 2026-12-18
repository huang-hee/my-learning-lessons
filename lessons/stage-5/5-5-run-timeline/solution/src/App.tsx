import { useState, type ReactElement } from 'react';
import { origin, recordings } from './recordings.ts';
import { buildTimeline } from './timeline.ts';
import { TimelinePanel } from './TimelinePanel.tsx';
import './styles.css';

type Cursor = {
  count: number;
  nowMs: number;
  replays: number;
};

export function App(): ReactElement {
  const [selected, setSelected] = useState<string>(recordings[0].id);
  const [cursors, setCursors] = useState<Record<string, Cursor>>({});
  const recording = recordings.find((item) => item.id === selected) ?? recordings[0];
  const initial = {
    count: recording.initialCount,
    nowMs: Date.parse(
      recording.events[recording.initialCount - 1]?.at ?? new Date(origin).toISOString(),
    ),
    replays: 0,
  };
  const cursor = cursors[recording.id] ?? initial;
  const prefix = recording.events.slice(0, cursor.count);
  const events = Array.from({ length: cursor.replays + 1 }, () => prefix).flat();
  const run = buildTimeline(recording.id, events, cursor.nowMs);

  function changeCursor(change: (previous: Cursor) => Cursor): void {
    setCursors((previous) => ({
      ...previous,
      [recording.id]: change(previous[recording.id] ?? initial),
    }));
  }

  function receiveNext(): void {
    changeCursor((previous) => {
      const next = recording.events[previous.count];
      if (!next) return previous;
      return {
        ...previous,
        count: previous.count + 1,
        nowMs: Math.max(previous.nowMs, Date.parse(next.at)),
        replays: 0,
      };
    });
  }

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
              onClick={() => setSelected(item.id)}
            >
              <strong>{item.title}</strong>
              <small>{item.description}</small>
            </button>
          ))}
        </aside>
        <section className="trace" aria-label="选中任务">
          <div className="trace-header">
            <h2>{recording.title}</h2>
            <p>{recording.description}</p>
          </div>
          <div className="controls" aria-label="样本事件控制">
            <button
              type="button"
              className="primary"
              onClick={receiveNext}
              disabled={cursor.count === recording.events.length}
            >
              收下一条事件
            </button>
            <button
              type="button"
              onClick={() => changeCursor((old) => ({ ...old, nowMs: old.nowMs + 500 }))}
            >
              再等 500 ms
            </button>
            <button
              type="button"
              disabled={!cursor.count}
              onClick={() => changeCursor((old) => ({ ...old, replays: old.replays + 1 }))}
            >
              重放已收事件
            </button>
            <button
              type="button"
              onClick={() => changeCursor(() => ({ count: 0, nowMs: origin, replays: 0 }))}
            >
              回到开头
            </button>
          </div>
          <p className="counts" aria-live="polite">
            进度 {cursor.count} / {recording.events.length} · 已交付 {events.length} 条
          </p>
          <TimelinePanel key={run.id} run={run} />
        </section>
      </div>
    </main>
  );
}
