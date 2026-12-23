import type { ReactElement } from 'react';
import type { RowStatus, SessionsModel } from './sessions-model.ts';
import type { SessionFilter } from './view-preferences.ts';

const filters: { value: SessionFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '进行中' },
  { value: 'archived', label: '已归档' },
];

const rowNotes: Partial<Record<RowStatus, string>> = {
  checking: '没有等到响应，正在核对',
  unknown: '仍然不知道有没有生效，刷新列表后再决定',
  failed: '上次操作没有生效',
};

interface SessionViewProps {
  model: SessionsModel;
  filter: SessionFilter;
  onFilter: (filter: SessionFilter) => void;
  selected: string | null;
  onSelect: (id: string) => void;
}

/** 会话列表的样子。数据从哪来、怎么缓存，它都不知道 */
export function SessionView({
  model,
  filter,
  onFilter,
  selected,
  onSelect,
}: SessionViewProps): ReactElement {
  const { snapshot, rows, refreshing, readError, status } = model;
  // 先叠加待确认的状态再筛选：在「进行中」里归档一行，它会立即离开列表
  const visible = rows.filter(
    (row) => filter === 'all' || row.archived === (filter === 'archived'),
  );
  const count = (...wanted: RowStatus[]) =>
    [...status.values()].filter((value) => wanted.includes(value)).length;
  const waiting = count('sending', 'checking', 'unknown');
  const failed = count('failed');

  return (
    <section className="sessions" aria-labelledby="sessions-title">
      <div className="list-heading">
        <div>
          <h2 id="sessions-title">会话列表</h2>
          <p className="meta">
            {snapshot
              ? `${rows.length} 条会话 · ${rows.filter((row) => row.archived).length} 条已归档 · 快照 #${snapshot.revision}`
              : '等待会话快照'}
          </p>
        </div>
        <button className="refresh" onClick={model.refresh}>
          刷新列表
        </button>
      </div>
      <div className="list-filters" role="group" aria-label="会话筛选">
        {filters.map(({ value, label }) => (
          <button key={value} aria-pressed={filter === value} onClick={() => onFilter(value)}>
            {label}
          </button>
        ))}
      </div>
      <div className="status" role="status">
        {refreshing && (snapshot ? '正在刷新，先显示现在的列表' : '正在读取会话')}
        {waiting > 0 && `${refreshing ? ' · ' : ''}${waiting} 项待确认`}
      </div>
      {readError && (
        <p className="problem" role="alert">
          列表没有读到最新的，可以再点一次刷新。
        </p>
      )}
      {failed > 0 && (
        <p className="problem" role="alert">
          {failed} 项操作没有生效，可以再试一次。
        </p>
      )}
      {snapshot && visible.length === 0 && <p className="empty">当前筛选下没有会话。</p>}
      <ul className="session-list">
        {visible.map((row) => {
          const step = status.get(row.id);
          const busy = step !== undefined && step !== 'failed';
          return (
            <li key={row.id} aria-label={row.title}>
              <div className="row-info">
                <h3>
                  <button
                    className="row-title"
                    aria-pressed={selected === row.id}
                    onClick={() => onSelect(row.id)}
                  >
                    {row.title}
                  </button>
                </h3>
                <p className="meta">{row.detail}</p>
                {step && rowNotes[step] && <p className="row-error">{rowNotes[step]}</p>}
              </div>
              <span className={row.archived ? 'badge archived' : 'badge'}>
                {row.archived ? '已归档' : '进行中'}
              </span>
              <button
                className="action"
                disabled={busy}
                onClick={() => model.setArchived(row.id, !row.archived)}
              >
                {busy ? '待确认' : row.archived ? '恢复' : '归档'}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
