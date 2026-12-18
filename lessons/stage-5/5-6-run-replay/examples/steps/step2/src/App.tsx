import { useMemo, useState } from 'react';
import type { RunEvent } from './events.ts';
import { jump } from './jump.ts';
import { normalizeReplay } from './normalizeReplay.ts';
import { projectReplay } from './projectReplay.ts';
import { recordingEvents, recordings } from './recordings.ts';
import { useReplayPlayer } from './useReplayPlayer.ts';

const eventLabels: Record<RunEvent['type'], string> = {
  'run.started': '开始执行',
  'message.delta': '收到回复片段',
  'message.completed': '回复完成',
  'tool.requested': '请求工具',
  'tool.approval_required': '等待人工确认',
  'tool.approval_resolved': '收到人工决定',
  'tool.completed': '记录工具结果',
  'tool.failed': '工具失败',
  'run.completed': '执行完成',
  'run.failed': '执行失败',
  'run.cancelled': '执行取消',
};

type Recording = (typeof recordings)[number];

function time(ms: number): string {
  const wholeSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = String(wholeSeconds % 60).padStart(2, '0');
  return `${String(minutes).padStart(2, '0')}:${seconds}.${Math.floor((ms % 1000) / 100)}`;
}

function Replay({ recording }: { recording: Recording }) {
  const timeline = useMemo(() => normalizeReplay(recordingEvents, recording.id), [recording.id]);
  const durationMs = timeline.at(-1)?.offsetMs ?? 0;
  const player = useReplayPlayer(durationMs);
  const position = Math.floor(player.positionMs);
  const frame = projectReplay(timeline, player.positionMs);
  const showSummary =
    frame.summary &&
    (frame.status !== '已完成' || ![...frame.messages.values()].includes(frame.summary));
  const activeSeq = frame.visible.at(-1)?.event.seq;
  const hasNext = position < durationMs;

  return (
    <section className="recording" aria-labelledby="recording-title">
      <div className="recording-header">
        <div>
          <p className="eyebrow">{recording.runLabel}</p>
          <h2 id="recording-title">{recording.label}</h2>
          <p className="question">{recording.prompt}</p>
        </div>
        <span className="run-state" role="status" aria-label="任务状态">
          {frame.status}
        </span>
      </div>

      <section className="transport" aria-label="回放控制">
        <div className="seek-header">
          <label htmlFor="playhead">回放位置</label>
          <div className="times">
            <output aria-label="游标时间">{time(player.positionMs)}</output>
            <span aria-hidden="true"> / </span>
            <span>{time(durationMs)}</span>
          </div>
        </div>
        <input
          id="playhead"
          type="range"
          min={0}
          max={durationMs}
          value={position}
          disabled={durationMs === 0}
          aria-valuetext={time(player.positionMs)}
          onChange={(event) => player.seek(event.currentTarget.valueAsNumber)}
        />
        <div className="transport-actions">
          <button
            className="play"
            type="button"
            disabled={durationMs === 0}
            onClick={player.playing ? player.pause : player.play}
          >
            {player.playing ? '暂停' : hasNext ? '播放' : '重新播放'}
          </button>
          <button
            type="button"
            disabled={position === 0}
            onClick={() => player.seek(jump(timeline, player.positionMs, 'previous'))}
          >
            上一事件
          </button>
          <button
            type="button"
            disabled={!hasNext}
            onClick={() => player.seek(jump(timeline, player.positionMs, 'next'))}
          >
            下一事件
          </button>
          <label className="speed">
            速度
            <select
              value={player.speed}
              onChange={(event) => player.changeSpeed(Number(event.currentTarget.value))}
            >
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={4}>4×</option>
            </select>
          </label>
        </div>
      </section>

      <div className="snapshot">
        <section aria-labelledby="history-title" className="panel">
          <div className="panel-heading">
            <h3 id="history-title">事件时间线</h3>
            <span>{frame.visible.length} 条</span>
          </div>
          <ol className="timeline">
            {frame.visible.map(({ event, offsetMs }) => (
              <li key={event.seq}>
                <button
                  type="button"
                  aria-current={event.seq === activeSeq ? 'step' : undefined}
                  onClick={() => player.seek(offsetMs)}
                >
                  <span className="dot" aria-hidden="true" />
                  {eventLabels[event.type]}
                  <span className="event-time">{time(offsetMs)}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="snapshot-title" className="panel details">
          <div className="panel-heading">
            <h3 id="snapshot-title">当时的状态</h3>
            <span>只读</span>
          </div>
          <div className="detail-block">
            <h4>助手回复</h4>
            {frame.messages.size ? (
              [...frame.messages].map(([id, message]) => <p key={id}>{message}</p>)
            ) : (
              <p className="muted">本时刻还没有回复片段。</p>
            )}
          </div>
          <div className="detail-block">
            <h4>工具与人工决定</h4>
            {frame.tools.size ? (
              [...frame.tools].map(([id, tool]) => (
                <article className="tool" key={id}>
                  <div className="tool-heading">
                    <code>{tool.name}</code>
                    <span>{tool.phase}</span>
                  </div>
                  {tool.arguments !== undefined && (
                    <pre aria-label="当时的工具参数">{JSON.stringify(tool.arguments, null, 2)}</pre>
                  )}
                  {tool.result !== undefined && (
                    <pre aria-label="当时的工具结果">{JSON.stringify(tool.result, null, 2)}</pre>
                  )}
                  {tool.error && <p>{tool.error}</p>}
                </article>
              ))
            ) : (
              <p className="muted">本时刻还没有工具请求。</p>
            )}
          </div>
          {showSummary && <p className="summary">{frame.summary}</p>}
        </section>
      </div>
    </section>
  );
}

export function App() {
  const [recording, setRecording] = useState<Recording>(recordings[0]);
  return (
    <main className="workbench">
      <header className="page-header">
        <div>
          <p className="eyebrow">Agent 工作台</p>
          <h1>执行过程回放</h1>
        </div>
        <span className="archive-label">教学录制 · 本地</span>
      </header>
      <div className="workspace">
        <aside aria-labelledby="recordings-title" className="library">
          <h2 id="recordings-title">执行记录</h2>
          {recordings.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={item.id === recording.id}
              onClick={() => setRecording(item)}
            >
              <span>{item.label}</span>
              <code>{item.id}</code>
            </button>
          ))}
        </aside>
        <Replay key={recording.id} recording={recording} />
      </div>
    </main>
  );
}
