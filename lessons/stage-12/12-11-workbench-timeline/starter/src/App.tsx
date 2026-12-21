import { useState, type ReactElement } from 'react';
import type { Intent, RunEvent, RunLog, RunStatus } from './events.ts';
import {
  failedRecording,
  failedRunId,
  liveRecording,
  liveRunId,
  recordCommand,
  sampleSources,
} from './recordings.ts';
import { commandFor, emptyLog, historyQuery, projectTimeline, receive } from './timeline.ts';
import './workbench.css';

type Run = {
  log: RunLog;
  through: number | null;
  result: { after: number; text: string; failed: boolean } | null;
};

const labels: Record<RunStatus, string> = {
  queued: '等待开始',
  running: '执行中',
  waiting_approval: '等待审批',
  completed: '已完成',
  failed: '运行失败',
  cancelled: '已取消',
};

const eventLabels: Record<RunEvent['eventType'], string> = {
  'run.started': '开始运行',
  'message.delta': '收到回答片段',
  'message.completed': '回答定稿',
  'tool.requested': '请求保存笔记',
  'tool.approval_required': '需要确认保存',
  'tool.approval_resolved': '记录审批决定',
  'tool.completed': '笔记已保存',
  'tool.failed': '工具未完成',
  'run.completed': '运行结束',
  'run.failed': '运行失败',
  'run.cancelled': '取消运行',
};

const recordings = { [liveRunId]: liveRecording, [failedRunId]: failedRecording };
type RunId = keyof typeof recordings;

function createRuns(): Record<RunId, Run> {
  return {
    [liveRunId]: {
      log: receive(emptyLog(liveRunId, sampleSources), liveRecording.slice(0, 1)),
      through: null,
      result: null,
    },
    [failedRunId]: {
      log: receive(emptyLog(failedRunId), failedRecording),
      through: null,
      result: null,
    },
  };
}

function TimelineRow({ event }: { event: RunEvent }): ReactElement {
  const detail =
    event.eventType === 'tool.approval_resolved'
      ? event.data.decision === 'approve'
        ? '同意保存'
        : '拒绝保存'
      : event.eventType === 'run.failed'
        ? event.data.error.message
        : event.eventType === 'run.completed'
          ? event.data.output
          : null;
  return (
    <li>
      <span className="sequence">#{event.seq}</span>
      <div>
        <strong>{eventLabels[event.eventType]}</strong>
        {detail !== null && <p>{detail}</p>}
      </div>
      {event.occurredAt !== undefined && (
        <time dateTime={event.occurredAt}>{event.occurredAt.slice(11, 19)}</time>
      )}
    </li>
  );
}

export function App(): ReactElement {
  const [runs, setRuns] = useState(createRuns);
  const [selected, setSelected] = useState<RunId>(liveRunId);
  const { log, through, result } = runs[selected];
  const view = projectTimeline(log, through ?? log.cursor);
  const replaying = through !== null;
  const canCancel = commandFor(view, 'cancel', replaying) !== null;
  const canApprove = commandFor(view, 'approve', replaying) !== null;
  const recorded = recordings[selected];
  const nextEvent = recorded.find(
    ({ seq }) => !log.events.some((event) => event.seq === seq) && !log.pending.has(seq),
  );

  function updateRun(id: RunId, update: (current: Run) => Run): void {
    setRuns((current) => ({ ...current, [id]: update(current[id]) }));
  }

  function push(events: readonly RunEvent[]): void {
    updateRun(selected, (current) => ({ ...current, log: receive(current.log, events) }));
  }

  function readHistory(fail: boolean): void {
    const runId = selected;
    const { after } = historyQuery(log);
    void Promise.resolve().then(() => {
      const history = recordings[runId].filter(({ seq }) => seq > after);
      updateRun(runId, (current) => ({
        ...current,
        log: fail ? current.log : receive(current.log, history),
        result: {
          after,
          text: fail ? '读取历史失败，已收到的事件已保留。' : `收到 ${history.length} 条历史事件。`,
          failed: fail,
        },
      }));
    });
  }

  function submit(intent: Intent): void {
    if (selected !== liveRunId) return;
    updateRun(selected, (current) => {
      const currentView = projectTimeline(current.log, current.through ?? current.log.cursor);
      const command = commandFor(currentView, intent, current.through !== null);
      if (command === null || current.through !== null) return current;
      if (current.log.events.some(({ seq }) => seq >= 7)) return current;

      const unseen = liveRecording.filter(
        ({ seq }) => !current.log.events.some((event) => event.seq === seq),
      );
      return { ...current, log: receive(current.log, [...unseen, ...recordCommand(command)]) };
    });
  }

  function replay(seq: number | null): void {
    updateRun(selected, (current) => ({ ...current, through: seq }));
  }

  return (
    <main>
      <header>
        <div>
          <p className="workspace">运营中心 / 差旅核对会话</p>
          <h1>Web 工作台与运行时间线</h1>
        </div>
        <label className="run-picker">
          当前运行
          <select
            value={selected}
            onChange={(event) =>
              setSelected(event.target.value === liveRunId ? liveRunId : failedRunId)
            }
          >
            <option value={liveRunId}>上海住宿费用核对</option>
            <option value={failedRunId}>差旅核对 · 失败记录</option>
          </select>
        </label>
      </header>

      <div className="layout">
        <div className="stack">
          <section className="panel" aria-labelledby="task">
            <div className="section-heading">
              <h2 id="task">核对上海住宿费</h2>
              <span className="status" data-status={view.status} role="status">
                {labels[view.status]}
              </span>
            </div>
            <p className="prompt">核对 680 元/晚的上海住宿费，整理差额并保存成笔记。</p>
            {view.messages.map(({ id, text, citations }) => (
              <div className="message" key={id}>
                <p>{text}</p>
                {citations.map((source) => (
                  <details key={source.sourceId}>
                    <summary>{source.title}</summary>
                    <p>{source.excerpt}</p>
                  </details>
                ))}
              </div>
            ))}
            {view.error !== null && (
              <p className="notice" role="alert">
                {view.error}
              </p>
            )}
            {view.output !== null && <p className="message">{view.output}</p>}
            {view.approval !== null && (
              <section className="approval" aria-labelledby="approval">
                <h3 id="approval">核对笔记预览</h3>
                <p>
                  <strong>{String(view.approval.arguments['title'])}</strong>
                </p>
                <p>{String(view.approval.arguments['content'])}</p>
                <div className="actions">
                  <button
                    className="primary"
                    disabled={!canApprove}
                    onClick={() => submit('approve')}
                  >
                    同意并保存
                  </button>
                  <button disabled={!canApprove} onClick={() => submit('reject')}>
                    拒绝保存
                  </button>
                </div>
              </section>
            )}
            {selected === liveRunId && (
              <button disabled={!canCancel} onClick={() => submit('cancel')}>
                取消运行
              </button>
            )}
          </section>

          <section className="panel" aria-labelledby="delivery">
            <h2 id="delivery">模拟事件交付</h2>
            <p className="metric" role="status">
              连续游标 <strong>{log.cursor}</strong> · 暂存 <strong>{log.pending.size}</strong> 条
            </p>
            <div className="actions">
              <button
                disabled={nextEvent === undefined}
                onClick={() => nextEvent && push([nextEvent])}
              >
                接收下一条
              </button>
              <button
                disabled={selected !== liveRunId || log.cursor >= 3}
                onClick={() => push([...liveRecording.slice(2, 3), ...liveRecording.slice(2, 3)])}
              >
                提前重复送达 #3
              </button>
            </div>
            <div className="actions">
              <button onClick={() => readHistory(false)}>
                {result?.failed ? '重试读取历史' : '读取历史'}
              </button>
              <button onClick={() => readHistory(true)}>模拟读取失败</button>
            </div>
            {result !== null && (
              <p
                className={result.failed ? 'notice' : 'message'}
                role={result.failed ? 'alert' : 'status'}
              >
                after={result.after} · {result.text}
              </p>
            )}
          </section>
        </div>

        <section className="panel timeline" aria-labelledby="timeline">
          <div className="section-heading">
            <h2 id="timeline">运行时间线</h2>
            <span className="muted">{view.events.length} 条事件</span>
          </div>
          <div className="replay">
            <label htmlFor="through">回放位置 #{through ?? log.cursor}</label>
            <button onClick={() => replay(null)} disabled={!replaying}>
              返回实时
            </button>
            <input
              id="through"
              type="range"
              value={through ?? log.cursor}
              min={0}
              max={log.cursor}
              step={1}
              onChange={(event) => replay(event.target.valueAsNumber)}
            />
            {replaying && <p className="notice">回放中，写入操作不可用。</p>}
          </div>
          {view.events.length === 0 && <p className="muted">这个位置还没有事件。</p>}
          <ol aria-label="运行事件">
            {view.events.map((event, index) => (
              <TimelineRow key={`${event.seq}-${index}`} event={event} />
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
}
