import type { ReplayApi, Run } from './model.ts';
import { replaySnapshot } from './replay.ts';

interface RunDeskProps {
  api: ReplayApi;
  rows: readonly Run[] | undefined;
  selected: Run | undefined;
  events: readonly string[];
  error: string;
  select: (id: string) => void;
  retry: () => void;
}

export function RunDesk({ api, rows, selected, events, error, select, retry }: RunDeskProps) {
  const snapshot = selected && replaySnapshot(selected, api);

  return (
    <div className="panes">
      <section aria-label="运行记录" className="history">
        <h2>运行记录</h2>
        {error ? (
          <p role="alert">
            {error} <button onClick={retry}>重试</button>
          </p>
        ) : rows === undefined ? (
          <p role="status">正在读取运行记录</p>
        ) : rows.length === 0 ? (
          <p>当前工作区没有运行。</p>
        ) : (
          <ul>
            {rows.map((row) => (
              <li key={row.id}>
                <button aria-pressed={row === selected} onClick={() => select(row.id)}>
                  {row.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="运行回放" className="replay">
        {selected ? (
          <>
            <h2>{selected.title}</h2>
            {snapshot ? (
              <dl>
                <div>
                  <dt>当次 Agent 版本</dt>
                  <dd>
                    {snapshot.projectName} v{snapshot.version}
                  </dd>
                </div>
                <div>
                  <dt>指令</dt>
                  <dd>{snapshot.instructions}</dd>
                </div>
                <div>
                  <dt>允许的工具</dt>
                  <dd>{snapshot.tools.join('、') || '无'}</dd>
                </div>
              </dl>
            ) : (
              <p>未绑定 Agent 项目</p>
            )}
            <h3>运行时间线</h3>
            <ol>
              {[...selected.events, ...events].map((event, index) => (
                <li key={`${index}:${event}`}>{event}</li>
              ))}
            </ol>
          </>
        ) : (
          <p>选择一条运行记录查看回放。</p>
        )}
      </section>
    </div>
  );
}
