import { useSyncExternalStore, type ReactElement } from 'react';
import { clearCommits, getSnapshot, subscribe, type CommitStat } from './perfStore.ts';

const BUILD = import.meta.env.DEV
  ? '开发构建'
  : import.meta.env['VITE_REACT_BUILD'] === 'profiling'
    ? '生产构建（profiling）'
    : '生产构建';

/** 示例页右下角的面板：最近几次提交各渲染了多少行、花了多久。 */
export function PerfPanel(): ReactElement {
  const { commits, timed } = useSyncExternalStore(subscribe, getSnapshot);
  return (
    <section className="perf" aria-label="渲染面板">
      <header className="perf__header">
        <h2>渲染面板</h2>
        <span className="perf__build">{BUILD}</span>
        <button type="button" onClick={clearCommits}>
          清空
        </button>
      </header>
      {!timed && commits.length > 0 && (
        <p className="perf__note">没有收到 onRender：普通生产构建不调用它，只有行数，没有耗时。</p>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">提交</th>
            <th scope="col">阶段</th>
            <th scope="col">渲染的行</th>
            <th scope="col">actualDuration</th>
            <th scope="col">baseDuration</th>
          </tr>
        </thead>
        <tbody>
          {commits.map((commit) => (
            <tr key={commit.seq} data-rows={commit.rows} data-actual={commit.actualDuration}>
              <td>#{commit.seq}</td>
              <td>{commit.phase ?? '—'}</td>
              <td>
                {commit.rows} / {commit.total}
                <span className="perf__sample">{describeSample(commit)}</span>
              </td>
              <td>{formatMs(commit.actualDuration)}</td>
              <td>{formatMs(commit.baseDuration)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {commits.length === 0 && (
        <p className="perf__note">在页面上打字、点选会话，这里会列出每次提交。</p>
      )}
    </section>
  );
}

function describeSample(commit: CommitStat): string {
  if (commit.rows === 0) return '';
  // 初始会话的 id 是 s-编号，新建的会话是 new-编号
  const names = commit.sample.map((id) =>
    id.startsWith('new-') ? '新建的会话' : id.replace(/^s-/, '会话 '),
  );
  return `（${names.join('、')}${commit.rows > names.length ? '……' : ''}）`;
}

function formatMs(ms: number | undefined): string {
  return ms === undefined ? '—' : `${ms.toFixed(1)} ms`;
}
