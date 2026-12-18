import { useEffect, useState, useSyncExternalStore } from 'react';
import { accounts, createSessionApi } from './session-api.ts';
import type { AccountId, ResponseMode, SessionApi } from './session-api.ts';
import { createSessionCache, getVisibleRows } from './session-cache.ts';
import type { SessionCache } from './session-cache.ts';
import { loadFilter, saveFilter } from './view-preferences.ts';
import type { SessionFilter } from './view-preferences.ts';

const filters: { value: SessionFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '进行中' },
  { value: 'archived', label: '已归档' },
];

const modes: { value: ResponseMode; label: string }[] = [
  { value: 'normal', label: '正常' },
  { value: 'slow', label: '慢响应' },
  { value: 'fail', label: '失败' },
];

function ModeSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ResponseMode;
  onChange: (mode: ResponseMode) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as ResponseMode)}>
        {modes.map((mode) => (
          <option key={mode.value} value={mode.value}>
            {mode.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function AccountPanel({
  account,
  cache,
  readMode,
  writeMode,
}: {
  account: AccountId;
  cache: SessionCache;
  readMode: ResponseMode;
  writeMode: ResponseMode;
}) {
  const state = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const [filter, setFilter] = useState(() => loadFilter(account));
  useEffect(() => {
    cache.ensure();
  }, [cache]);

  const rows = getVisibleRows(state);
  const visibleRows = rows.filter(
    (row) => filter === 'all' || row.archived === (filter === 'archived'),
  );
  const archived = rows.filter((row) => row.archived).length;

  function selectFilter(next: SessionFilter) {
    setFilter(next);
    saveFilter(account, next);
  }

  return (
    <section className="sessions" aria-labelledby="sessions-title">
      <div className="list-heading">
        <div>
          <h2 id="sessions-title">会话列表</h2>
          <p className="meta">
            {state.confirmed
              ? `${rows.length} 条会话 · ${archived} 条已归档 · 快照 #${state.confirmed.revision}`
              : '等待会话快照'}
          </p>
        </div>
        <button className="refresh" onClick={() => void cache.refresh(readMode)}>
          刷新列表
        </button>
      </div>
      <div className="list-filters" role="group" aria-label="会话筛选">
        {filters.map(({ value, label }) => (
          <button key={value} aria-pressed={filter === value} onClick={() => selectFilter(value)}>
            {label}
          </button>
        ))}
      </div>
      <div className="status" role="status">
        {state.refreshing ? (state.confirmed ? '正在刷新，保留当前列表' : '正在读取会话') : ''}
        {state.pending.size > 0 && `${state.refreshing ? ' · ' : ''}${state.pending.size} 项待确认`}
      </div>
      {state.readError && (
        <p className="problem" role="alert">
          列表请求失败。调整读取模式后可重试。
        </p>
      )}
      {state.writeErrors.size > 0 && (
        <p className="problem" role="alert">
          {state.writeErrors.size} 项归档操作失败。调整写入模式后可重试。
        </p>
      )}
      {state.confirmed &&
        (visibleRows.length ? (
          <ul className="session-list">
            {visibleRows.map((row) => (
              <li key={row.id} aria-label={row.title}>
                <div className="row-info">
                  <h3>{row.title}</h3>
                  <p className="meta">{row.detail}</p>
                  {state.writeErrors.has(row.id) && <p className="row-error">上次操作失败</p>}
                </div>
                <span className={row.archived ? 'badge archived' : 'badge'}>
                  {row.archived ? '已归档' : '进行中'}
                </span>
                <button
                  className="action"
                  disabled={state.pending.has(row.id)}
                  onClick={() => void cache.setArchived(row.id, !row.archived, writeMode)}
                >
                  {state.pending.has(row.id) ? '待确认' : row.archived ? '恢复' : '归档'}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">当前筛选下没有会话。</p>
        ))}
    </section>
  );
}

export function App({ api }: { api?: SessionApi } = {}) {
  const [account, setAccount] = useState<AccountId>('reviewer');
  const [readMode, setReadMode] = useState<ResponseMode>('normal');
  const [writeMode, setWriteMode] = useState<ResponseMode>('normal');
  const [caches] = useState(() => {
    const source = api ?? createSessionApi();
    return {
      reviewer: createSessionCache(source, 'reviewer'),
      coordinator: createSessionCache(source, 'coordinator'),
    };
  });

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand-mark" aria-hidden="true">
          ▤
        </span>
        <strong>差旅复核工作台</strong>
      </header>
      <main className="workbench">
        <header className="heading">
          <div>
            <h1>差旅会话</h1>
            <p>核对制度原文，跟踪进行中与已归档的会话。</p>
          </div>
          <label>
            演示账号
            <select
              value={account}
              onChange={(event) => setAccount(event.target.value as AccountId)}
            >
              {accounts.map(({ id, name, role }) => (
                <option key={id} value={id}>
                  {name} · {role}
                </option>
              ))}
            </select>
          </label>
        </header>
        <section className="controls" aria-labelledby="controls-title">
          <div>
            <h2 id="controls-title">模拟响应</h2>
            <p className="meta">本地教学数据源。设置对下一次操作生效。</p>
          </div>
          <ModeSelect label="读取模式" value={readMode} onChange={setReadMode} />
          <ModeSelect label="写入模式" value={writeMode} onChange={setWriteMode} />
        </section>
        <AccountPanel
          key={account}
          account={account}
          cache={caches[account]}
          readMode={readMode}
          writeMode={writeMode}
        />
      </main>
    </div>
  );
}
