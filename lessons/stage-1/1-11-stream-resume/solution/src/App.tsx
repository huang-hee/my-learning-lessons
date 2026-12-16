import { useEffect, useState } from 'react';
import { AgentApiError, createRun, sameOriginApi } from './agentApi.ts';
import { canCancel } from './runState.ts';
import { useRunEvents, type ConnectionStatus } from './useRunEvents.ts';

// region storage
// 刷新页面后要接着看同一个任务，只需要记住任务 id：文字、序号都能从服务端重新补齐。
// 用 sessionStorage：同一个标签页刷新后还在，另开的标签页各看各的任务
const STORAGE_KEY = 'lesson-1.11:run-id';

function loadRunId(): string | null {
  return sessionStorage.getItem(STORAGE_KEY);
}

function saveRunId(runId: string | null) {
  if (runId === null) sessionStorage.removeItem(STORAGE_KEY);
  else sessionStorage.setItem(STORAGE_KEY, runId);
}
// endregion storage

const SCENARIOS = [
  { input: '[[scenario:slow]] 讲讲流式输出', label: '慢速回复（约 15 秒）' },
  { input: '[[scenario:tool-approval]] 帮我记一下购物清单', label: '等待确认（连接一直开着）' },
];

const CONNECTION_TEXT: Record<ConnectionStatus, string> = {
  idle: '未连接',
  connecting: '连接中',
  open: '已连接',
  retrying: '重连中',
  closed: '已结束',
  failed: '连接失败',
};

const RUN_TEXT = {
  queued: '排队中',
  running: '执行中',
  waiting_approval: '等待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
} as const;

/** 示例页：发起任务，断网、刷新后看连接怎样恢复。这个文件是现成的，练习里不用改 */
export function App() {
  const [runId, setRunId] = useState<string | null>(loadRunId);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { run, connection, cancel } = useRunEvents(runId);
  const text = run.messages.map((message) => message.text).join('');

  // 刷新页面后，开关仍是刷新前的状态：读一次
  useEffect(() => {
    void fetch('/__network')
      .then((response) => response.json() as Promise<{ offline: boolean }>)
      .then((body) => setOffline(body.offline))
      .catch(() => {});
  }, []);

  async function start(input: string) {
    setError(null);
    try {
      const created = await createRun(sameOriginApi, input);
      saveRunId(created.id);
      setRunId(created.id);
    } catch (cause) {
      setError(cause instanceof AgentApiError ? cause.message : '网络出错，没能发起任务');
    }
  }

  // 开发服务器上的开关：断开时切断正在转发的事件流，之后的请求都连不上
  async function toggleNetwork() {
    const response = await fetch('/__network', { method: 'POST' });
    setOffline(((await response.json()) as { offline: boolean }).offline);
  }

  async function stop() {
    try {
      await cancel();
    } catch {
      setError('停止任务的请求没有成功，可能是网络断开了');
    }
  }

  return (
    <main className="page">
      <header>
        <h1>中断、恢复与断线续传</h1>
        <div className="page__buttons">
          {SCENARIOS.map(({ input, label }) => (
            <button key={input} type="button" onClick={() => void start(input)}>
              {label}
            </button>
          ))}
        </div>
      </header>

      {error !== null && (
        <p role="alert" className="page__error">
          {error}
        </p>
      )}

      <dl className="page__panel" aria-label="连接情况">
        <div>
          <dt>当前序号</dt>
          <dd>{run.lastSeq}</dd>
        </div>
        <div>
          <dt>连接状态</dt>
          <dd>{CONNECTION_TEXT[connection.status]}</dd>
        </div>
        <div>
          <dt>重连次数</dt>
          <dd>{connection.reconnects}</dd>
        </div>
        <div>
          <dt>任务状态</dt>
          <dd>{runId === null ? '无' : RUN_TEXT[run.status]}</dd>
        </div>
      </dl>
      {connection.error !== null && <p className="page__error">{connection.error}</p>}
      {!offline && connection.status === 'retrying' && (
        <p className="page__hint">
          网络已经恢复，但要等到下一次重连才会连上：重连前的等待按退避越来越长，最长约 30 秒。
        </p>
      )}

      <div className="page__buttons">
        <button type="button" className="secondary" onClick={() => void toggleNetwork()}>
          {offline ? '恢复网络' : '断开网络'}
        </button>
        <button type="button" className="secondary" onClick={() => window.location.reload()}>
          刷新页面
        </button>
        {runId !== null && canCancel(run) && (
          <button type="button" className="secondary" onClick={() => void stop()}>
            停止任务
          </button>
        )}
      </div>

      <p className="page__text" aria-live="polite">
        {text || (runId === null ? '点上面的按钮发起一个任务' : '…')}
      </p>
    </main>
  );
}
