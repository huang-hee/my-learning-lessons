// 回放页面。这个文件是现成的，练习里不用改。
import { useRef, useState, type ReactElement } from 'react';
import { eventLabels, formatOffset, formatWait } from './format.ts';
import { jump } from './jump.ts';
import { approvalLabels, formatMs, runLabels, toolLabel } from './labels.ts';
import { elapsed, isTerminal, type RunTimeline } from './model.ts';
import { realOffset } from './normalizeReplay.ts';
import { append, emptyReplay, frameAt } from './projectReplay.ts';
import { recordings, type Recording } from './recordings.ts';
import type { ReplayEntry } from './replay.ts';
import { TimeBar } from './TimeBar.tsx';
import { useReplayPlayer } from './useReplayPlayer.ts';

/** 记录很长时，只列出最近的这么多条 */
const SHOWN = 100;

function Waits({ entries }: { entries: readonly ReplayEntry[] }): ReactElement | null {
  const waits = entries.flatMap((entry, index) => {
    const before = entries[index - 1];
    if (!before) return [];
    const real = entry.offsetMs - before.offsetMs;
    const played = entry.playMs - before.playMs;
    return real > played ? [{ seq: before.event.seq, real, played, at: before.offsetMs }] : [];
  });
  if (waits.length === 0) return null;
  return (
    <ul className="waits" aria-label="压缩过的等待">
      {waits.map(({ seq, real, played, at }) => (
        <li key={seq}>
          {formatOffset(at)} 起等待 {formatWait(real)}，播放时压缩为 {formatWait(played)}
        </li>
      ))}
    </ul>
  );
}

function History(props: {
  entries: readonly ReplayEntry[];
  count: number;
  run: RunTimeline;
  onSeek: (playMs: number) => void;
}): ReactElement {
  const { entries, count, run, onSeek } = props;
  const ignored = new Set(run.illegalEvents.map((event) => event.seq));
  return (
    <section aria-labelledby="history-title" className="panel">
      <div className="panel-heading">
        <h3 id="history-title">事件时间线</h3>
        <span>{count} 条</span>
      </div>
      <ol className="timeline">
        {entries.slice(Math.max(0, count - SHOWN), count).map(({ event, offsetMs, playMs }) => (
          <li key={event.seq}>
            <button
              type="button"
              aria-current={event.seq === entries[count - 1]?.event.seq ? 'step' : undefined}
              onClick={() => onSeek(playMs)}
            >
              <span className="dot" aria-hidden="true" />
              <span>
                {eventLabels[event.type]}
                {(ignored.has(event.seq) || (run.gap && event.seq > run.gap.to)) && (
                  <small> · 没有采用</small>
                )}
              </span>
              <span className="event-time">{formatOffset(offsetMs)}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Tools({ run, nowMs }: { run: RunTimeline; nowMs: number }): ReactElement {
  if (run.tools.length === 0) return <p className="muted">本时刻还没有工具请求。</p>;
  return (
    <>
      {run.tools.slice(-20).map((tool) => {
        const ms = elapsed(tool, nowMs);
        return (
          <article className="tool" key={tool.callId}>
            <div className="tool-heading">
              <code>{tool.name}</code>
              <span>
                {toolLabel(tool)}
                {ms !== null && ` · ${formatMs(ms)}`}
              </span>
            </div>
            {tool.approvals.map((approval) => (
              <p key={approval.seq} className="muted">
                人工确认：{approvalLabels[approval.status]}
              </p>
            ))}
            {tool.arguments && (
              <pre aria-label="当时的工具参数">{JSON.stringify(tool.arguments, null, 2)}</pre>
            )}
            {tool.result && (
              <pre aria-label="当时的工具结果">{JSON.stringify(tool.result, null, 2)}</pre>
            )}
            {tool.error && <p>{tool.error.message}</p>}
          </article>
        );
      })}
    </>
  );
}

// region replay
function ReplayView({ recording }: { recording: Recording }): ReactElement {
  const live = recording.live ?? [];
  const [replay, setReplay] = useState(() => append(emptyReplay(recording.id), recording.events));
  const [arrived, setArrived] = useState(0);
  const { entries, durationMs } = replay;
  // 录完的从头看，还在执行的从最新处看
  const player = useReplayPlayer(durationMs, recording.live ? durationMs : 0);
  const slider = useRef<HTMLInputElement>(null);

  const { count, run, messages } = frameAt(replay, player.positionMs);
  const offsetMs = realOffset(entries, player.positionMs);
  // 「现在」是回放到的那一刻，不是用户看回放的此刻
  const nowMs = Date.parse(entries[0]?.event.at ?? '') + offsetMs;
  const atEnd = player.positionMs === durationMs;
  const behind = entries.length - count;
  // endregion replay

  function receiveNext() {
    const next = live[arrived];
    if (!next) return;
    setArrived(arrived + 1);
    setReplay((current) => append(current, [next]));
  }

  return (
    <section className="recording" aria-labelledby="recording-title">
      <div className="recording-header">
        <div>
          <p className="eyebrow">{recording.runLabel}</p>
          <h2 id="recording-title">{recording.label}</h2>
          <p className="question">{recording.prompt}</p>
        </div>
        <span className="run-state" role="status" aria-label="任务状态">
          {runLabels[run.status]}
        </span>
      </div>

      <section className="transport" aria-label="回放控制">
        <div className="seek-header">
          <label htmlFor="playhead">回放位置</label>
          <div className="times">
            {/* output 自带 status 角色，不关掉的话，播放时读屏会一直念时间 */}
            <output aria-label="游标时间" aria-live="off">
              {formatOffset(offsetMs)}
            </output>
            <span aria-hidden="true"> / </span>
            <span>{formatOffset(entries.at(-1)?.offsetMs ?? 0)}</span>
          </div>
        </div>
        <TimeBar
          ref={slider}
          replay={replay}
          positionMs={player.positionMs}
          count={count}
          onSeek={player.seek}
        />
        <Waits entries={entries} />
        <div className="transport-actions">
          <button
            className="play"
            type="button"
            disabled={durationMs === 0}
            onClick={player.playing ? player.pause : player.play}
          >
            {player.playing ? '暂停' : atEnd ? '重新播放' : '播放'}
          </button>
          <button
            type="button"
            aria-disabled={player.positionMs === 0}
            onClick={() => player.seek(jump(entries, player.positionMs, 'previous'))}
          >
            上一事件
          </button>
          <button
            type="button"
            aria-disabled={atEnd}
            onClick={() => player.seek(jump(entries, player.positionMs, 'next'))}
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
        {live.length > 0 && (
          <div className="transport-actions live">
            <button type="button" aria-disabled={arrived === live.length} onClick={receiveNext}>
              收下一条事件
            </button>
            {behind > 0 ? (
              <button
                type="button"
                onClick={() => {
                  player.seek(durationMs);
                  // 这个按钮马上要消失，先把焦点放到时间条上
                  slider.current?.focus();
                }}
              >
                回到最新（落后 {behind} 条）
              </button>
            ) : (
              <span>{arrived === live.length ? '任务已结束' : '正在跟随最新事件'}</span>
            )}
          </div>
        )}
      </section>

      {run.gap && (
        <p className="notice">
          录制里没有第{' '}
          {run.gap.from === run.gap.to ? run.gap.from : `${run.gap.from}～${run.gap.to}`}{' '}
          条，从这里往后的状态说不准。
        </p>
      )}

      <div className="snapshot">
        <History entries={entries} count={count} run={run} onSeek={player.seek} />
        <section aria-labelledby="snapshot-title" className="panel details">
          <div className="panel-heading">
            <h3 id="snapshot-title">当时的状态</h3>
            <span>只读</span>
          </div>
          <div className="detail-block">
            <h4>助手回复</h4>
            {messages.size === 0 && <p className="muted">本时刻还没有回复片段。</p>}
            {[...messages].map(([id, message]) => (
              <p key={id}>{message}</p>
            ))}
          </div>
          <div className="detail-block">
            <h4>工具与人工决定</h4>
            <Tools run={run} nowMs={nowMs} />
          </div>
          {isTerminal(run.status) && run.output && ![...messages.values()].includes(run.output) && (
            <p className="summary">{run.output}</p>
          )}
          {run.error && <p className="summary">{run.error.message}</p>}
        </section>
      </div>
    </section>
  );
}

export function App(): ReactElement {
  const [recording, setRecording] = useState(recordings[0]);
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
        <ReplayView key={recording.id} recording={recording} />
      </div>
    </main>
  );
}
