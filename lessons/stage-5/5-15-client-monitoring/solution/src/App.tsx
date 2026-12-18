import { useEffect, useRef, useState } from 'react';
import { KINDS, POLICY, STATUS, type ReceiverStatus, type Report } from './events';
import { createMonitor, type MonitorState } from './monitor';
import './styles.css';

const initial: MonitorState = { pending: 0, dropped: 0, phase: 'idle' };
const phases = {
  idle: '待发送',
  sending: '发送中',
  retrying: '等待重试',
  discarded: '已丢弃失败批次',
};
const kinds = { log: '日志', action: '行为', error: '异常', performance: '性能' } satisfies Record<
  (typeof KINDS)[keyof typeof KINDS],
  string
>;
const names: Record<Report['name'], string> = {
  workspace_ready: '工作台已开启',
  citation_opened: '打开引用',
  policy_lookup_failed: '核对请求失败',
  runtime_error: '运行时错误',
  promise_rejection: '未处理的拒绝',
  policy_lookup: '核对耗时',
};

const privateExample = '仅在工作台显示：样例填写人 / 某人@example.invalid';

type Policy = { kbId: string; docId: string; version: number; nightlyLimit: number };

export function App() {
  const monitor = useRef<ReturnType<typeof createMonitor> | null>(null);
  const receiverVersion = useRef(0);
  const [monitoring, setMonitoring] = useState(true);
  const [state, setState] = useState(initial);
  const [status, setStatus] = useState<ReceiverStatus>();
  const [receiverError, setReceiverError] = useState('');
  const [togglingFailure, setTogglingFailure] = useState(false);
  const [showCitation, setShowCitation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [policy, setPolicy] = useState<Policy>();
  const [lookupFailed, setLookupFailed] = useState(false);

  // #region owner
  useEffect(() => {
    if (!monitoring) return;
    const client = createMonitor({ onChange: setState });
    monitor.current = client;
    client.record('workspace_ready', { note: privateExample });

    return () => {
      client.dispose();
      monitor.current = null;
    };
  }, [monitoring]);
  // #endregion owner

  useEffect(() => {
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const version = receiverVersion.current;
      try {
        const response = await fetch(STATUS, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const next = (await response.json()) as ReceiverStatus;
        if (!controller.signal.aborted && version === receiverVersion.current) {
          setStatus(next);
          setReceiverError('');
        }
      } catch {
        if (!controller.signal.aborted && version === receiverVersion.current) {
          setReceiverError('接收端暂不可读');
        }
      } finally {
        if (!controller.signal.aborted) poll = setTimeout(() => void refresh(), 400);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(poll);
    };
  }, []);

  async function toggleFailure() {
    if (!status) return;
    setTogglingFailure(true);
    try {
      const response = await fetch(STATUS, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(!status.failing),
      });
      if (!response.ok) throw new Error();
      const next = (await response.json()) as { failing: boolean };
      receiverVersion.current += 1;
      setReceiverError('');
      setStatus((previous) => (previous ? { ...previous, failing: next.failing } : previous));
    } catch {
      setReceiverError('无法切换接收端状态');
    } finally {
      setTogglingFailure(false);
    }
  }

  // #region measure-lookup
  async function lookupPolicy() {
    setBusy(true);
    setLookupFailed(false);
    const start = performance.now();
    try {
      const response = await fetch(POLICY, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error();
      setPolicy((await response.json()) as Policy);
      performance.measure('policy_lookup', { start });
      performance.clearMeasures('policy_lookup');
    } catch {
      monitor.current?.record('policy_lookup_failed');
      setLookupFailed(true);
    } finally {
      setBusy(false);
    }
  }
  // #endregion measure-lookup

  function openCitation() {
    if (!showCitation) monitor.current?.record('citation_opened', { excerpt: privateExample });
    setShowCitation(!showCitation);
  }

  return (
    <main>
      <header className="page-title">
        <div>
          <p>Agent 工作台 · 差旅制度</p>
          <h1>客户端监控</h1>
        </div>
        <button
          onClick={() => {
            if (monitoring) setState(initial);
            setMonitoring(!monitoring);
          }}
        >
          {monitoring ? '停止采集' : '开始采集'}
        </button>
      </header>

      <div className="workbench">
        <section aria-labelledby="policy-title">
          <h2 id="policy-title">差旅制度核对</h2>
          <div className="policy">
            <p>住宿报销每晚最高多少？</p>
            {policy && (
              <strong>
                ¥{policy.nightlyLimit}
                <small> / 晚</small>
              </strong>
            )}
            {lookupFailed && <p role="alert">核对请求失败</p>}
          </div>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => void lookupPolicy()}>
              {busy ? '核对中…' : '核对住宿上限'}
            </button>
            <button aria-expanded={showCitation} onClick={openCitation}>
              {showCitation ? '收起制度引用' : '打开制度引用'}
            </button>
          </div>
          {showCitation && (
            <blockquote>
              <p>国内差旅住宿报销上限为每晚 650 元。</p>
              <footer>
                {policy?.kbId ?? 'travel'} / {policy?.docId ?? 'expense-policy'} · 第{' '}
                {policy?.version ?? 2} 版
              </footer>
              <footer>{privateExample}</footer>
            </blockquote>
          )}
        </section>

        <section aria-labelledby="controls-title">
          <h2 id="controls-title">故障与上报</h2>
          <dl className="counters">
            <div>
              <dt>待确认</dt>
              <dd aria-label="待确认事件">{state.pending}</dd>
            </div>
            <div>
              <dt>已丢弃</dt>
              <dd aria-label="已丢弃事件">{state.dropped}</dd>
            </div>
            <div>
              <dt>发送状态</dt>
              <dd>{monitoring ? phases[state.phase] : '已停止'}</dd>
            </div>
          </dl>
          <div className="actions">
            <button onClick={() => void monitor.current?.flush()} disabled={!monitoring}>
              立即发送
            </button>
            <button onClick={() => void toggleFailure()} disabled={!status || togglingFailure}>
              {status?.failing ? '恢复接收' : '模拟接收失败'}
            </button>
            <button
              onClick={() =>
                setTimeout(() => {
                  throw new Error(privateExample);
                }, 0)
              }
            >
              触发脚本异常
            </button>
            <button onClick={() => void Promise.reject(new Error(privateExample))}>
              触发未处理的拒绝
            </button>
          </div>
        </section>
      </div>

      <section aria-labelledby="receipt-title">
        <div className="receipt-title">
          <h2 id="receipt-title">本机接收记录</h2>
          <span className={status?.failing ? 'fault' : 'ready'}>
            {receiverError || (status ? (status.failing ? '返回 503' : '接收中') : '连接中')}
          </span>
        </div>
        <p className="counts">
          上报请求 <b>{status?.requests ?? 0}</b> · 失败 <b>{status?.rejected ?? 0}</b> · 已接收{' '}
          <b>{status?.accepted ?? 0}</b>
        </p>
        {status?.recent.length ? (
          <table>
            <thead>
              <tr>
                <th scope="col">类别</th>
                <th scope="col">事件</th>
                <th scope="col">耗时</th>
              </tr>
            </thead>
            <tbody>
              {status.recent.map((event) => (
                <tr key={event.id}>
                  <td>{kinds[event.kind]}</td>
                  <td>{names[event.name]}</td>
                  <td>{'durationMs' in event ? `${event.durationMs} ms` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="empty">暂无接收记录</p>
        )}
      </section>
    </main>
  );
}
