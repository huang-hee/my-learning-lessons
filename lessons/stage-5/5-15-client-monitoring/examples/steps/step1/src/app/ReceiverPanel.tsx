// 本机接收端看到了什么。练习里不用改。
import { useEffect, useState } from 'react';
import type { Report } from '../diagnostics/report.ts';
import type { TransportState } from '../diagnostics/transport.ts';

type Issue = {
  fingerprint: string;
  type: string;
  place: string;
  component?: string;
  count: number;
  visits: number;
  firstRelease: string;
  lastRelease: string;
};
type Status = {
  failing: boolean;
  lost: number;
  issues: Issue[];
  recent: Report[];
  traces: string[];
};

const STATUS = '/__monitor/status';

type Props = { state: TransportState; onFlush: () => void };

export function ReceiverPanel({ state, onFlush }: Props) {
  const [status, setStatus] = useState<Status>();

  useEffect(() => {
    const read = () =>
      fetch(STATUS)
        .then((response) => response.json() as Promise<Status>)
        .then(setStatus, () => {});
    void read();
    const timer = setInterval(() => void read(), 1000);
    return () => clearInterval(timer);
  }, []);

  const latest = status?.recent[0];
  return (
    <section className="panel wide" aria-labelledby="receiver-title">
      <h2 id="receiver-title">接收端收到的</h2>
      <div className="row">
        <span>
          待确认 {state.pending}，已丢弃 {state.dropped}，{state.phase}
          {status !== undefined && status.lost > 0 && `，接收端得知丢了 ${status.lost} 条`}
        </span>
        <button type="button" onClick={onFlush}>
          立即发送
        </button>
        <button
          type="button"
          onClick={() =>
            void fetch(STATUS, { method: 'POST', body: JSON.stringify(!status?.failing) })
          }
        >
          {status?.failing ? '恢复接收' : '模拟接收失败'}
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>错误</th>
            <th>位置</th>
            <th>次数</th>
            <th>影响访问</th>
          </tr>
        </thead>
        <tbody>
          {status?.issues.map((issue) => (
            <tr key={issue.fingerprint}>
              <td>{issue.type}</td>
              <td>
                {issue.place}
                {issue.component && <small>组件 {issue.component}</small>}
              </td>
              <td>{issue.count}</td>
              <td>{issue.visits}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {latest && (
        <>
          <p>
            最近一条
            {latest.traceId && status.traces.includes(latest.traceId) && '，服务端有同一个追踪编号'}
          </p>
          <pre>{JSON.stringify(latest, null, 2)}</pre>
        </>
      )}
    </section>
  );
}
