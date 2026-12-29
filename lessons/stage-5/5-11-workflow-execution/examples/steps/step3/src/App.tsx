import { useEffect, useState } from 'react';
import { runLabels } from './labels.ts';
import { RunCanvas } from './RunCanvas.tsx';
import { cancel, goTo, openFromAddress, publish, retry, runStore, start } from './runStore.ts';
import { isEnded } from './shared/contract.ts';
import { StepPanel } from './StepPanel.tsx';
import { useStore } from './store.ts';

/** 填好输入，开始、取消、重试 */
function Toolbar() {
  const [city, setCity] = useState('上海');
  const [amount, setAmount] = useState('820');
  const running = useStore(runStore, ({ run }) => run !== null && !isEnded(run));
  // 重试过的不能再重试，要到最后一次运行上去重试
  const retryable = useStore(
    runStore,
    ({ run, runs }) =>
      (run?.status === 'failed' || run?.status === 'cancelled') &&
      !runs.some((other) => other.retry_of === run.id),
  );
  return (
    <form
      className="toolbar"
      onSubmit={(event) => {
        event.preventDefault();
        void start({ city, amount: Number(amount) });
      }}
    >
      <label>
        城市
        <input value={city} onChange={(event) => setCity(event.target.value)} />
      </label>
      <label>
        每晚金额（元）
        <input type="number" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <button type="submit" className="primary">
        运行
      </button>
      <button type="button" disabled={!running} onClick={() => void cancel()}>
        取消
      </button>
      <button type="button" disabled={!retryable} onClick={() => void retry()}>
        重试
      </button>
    </form>
  );
}

function RunSummary() {
  const version = useStore(runStore, (state) => state.version);
  const status = useStore(runStore, ({ run }) => run?.status);
  const live = useStore(runStore, (state) => state.live);
  return (
    <p className="run-summary" aria-label="运行状态">
      第 {version} 版定义
      {status && `，${runLabels[status]}`}
      {!live && '，连接断开，正在重连'}
    </p>
  );
}

function History() {
  const runs = useStore(runStore, (state) => state.runs);
  const current = useStore(runStore, ({ run }) => run?.id);
  return (
    <section className="history">
      <h2>运行记录</h2>
      {runs.length === 0 && <p>还没有运行过。</p>}
      <ul>
        {runs.map((run) => (
          <li key={run.id}>
            <button
              type="button"
              aria-current={run.id === current}
              onClick={() => void goTo(run.id)}
            >
              {run.id}
              <small>
                第 {run.workflow_version} 版，{runLabels[run.status]}
                {run.retry_of && `，重试 ${run.retry_of}`}
              </small>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => void goTo(null)}>
        看最新的定义
      </button>
    </section>
  );
}

function Publish() {
  const [text, setText] = useState('');
  const problems = useStore(runStore, (state) => state.problems);
  return (
    <form
      className="publish"
      onSubmit={(event) => {
        event.preventDefault();
        void publish(text);
      }}
    >
      <h2>发布新的一版</h2>
      <label>
        流程文件
        <textarea
          rows={4}
          value={text}
          placeholder="在 5.10 的画布上全选、复制，粘贴到这里"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <button type="submit" disabled={text === ''}>
        发布
      </button>
      {problems.length > 0 && (
        <ul role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </form>
  );
}

function Message() {
  const message = useStore(runStore, (state) => state.message);
  return <p role="status">{message}</p>;
}

/** 打开地址里写的那一次运行。开发时改了代码，页面不刷新，open 会换成新的，就再打开一次 */
function useAddress(open: () => Promise<void>) {
  useEffect(() => {
    void open();
    const onPopState = () => void open();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [open]);
}

export function App() {
  useAddress(openFromAddress);

  return (
    <main className="workbench">
      <header className="page-header">
        <h1>差旅费用核对</h1>
        <RunSummary />
      </header>
      <div className="workspace">
        <section className="sheet" aria-label="运行画布">
          <Toolbar />
          <div className="workflow-canvas">
            <RunCanvas />
          </div>
          <Message />
        </section>
        <aside className="side" aria-label="运行信息">
          <StepPanel />
          <History />
          <Publish />
        </aside>
      </div>
    </main>
  );
}
