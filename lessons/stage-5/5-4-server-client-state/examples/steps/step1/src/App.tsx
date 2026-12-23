import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { HandwrittenWorkspace } from './HandwrittenWorkspace.tsx';
import { createQueryClient } from './query-client.ts';
import { forgetAccount } from './query-sessions.ts';
import { QueryWorkspace } from './QueryWorkspace.tsx';
import { createRequestCache } from './request-cache.ts';
import { withRequestLog } from './request-log.ts';
import type { RequestLog } from './request-log.ts';
import { accounts, createSessionApi } from './session-api.ts';
import type { AccountId, ReadMode, SessionApi, WriteMode } from './session-api.ts';
import { createSessionCache } from './session-cache.ts';
import type { SessionCache } from './session-cache.ts';
import { changeView, useViewInUrl } from './view-in-url.ts';
import { loadFilter, saveFilter } from './view-preferences.ts';
import type { SessionFilter } from './view-preferences.ts';

type Implementation = 'handwritten' | 'query';

const implementations: Record<Implementation, string> = {
  handwritten: '手写缓存',
  query: 'TanStack Query',
};
const readModes: Record<ReadMode, string> = { normal: '正常', slow: '慢响应', fail: '失败' };
const writeModes: Record<WriteMode, string> = {
  normal: '正常',
  slow: '慢响应',
  fail: '被拒绝',
  lost: '超时，其实执行了',
  dropped: '超时，也没有执行',
};

function createServices(source: SessionApi) {
  const log = withRequestLog(source);
  return {
    log,
    requests: createRequestCache({ staleTime: 30_000 }),
    sessions: {
      reviewer: createSessionCache(log.api, 'reviewer'),
      coordinator: createSessionCache(log.api, 'coordinator'),
    },
    queryClient: createQueryClient(),
  };
}

export function App({
  api,
  initialImplementation = 'handwritten',
}: {
  api?: SessionApi;
  initialImplementation?: Implementation;
}): ReactElement {
  const [teaching] = useState(createSessionApi);
  const [services, setServices] = useState(() => createServices(api ?? teaching));
  const [modes, setModes] = useState({ ...teaching.modes });
  const [implementation, setImplementation] = useState<Implementation>(initialImplementation);
  const [account, setAccount] = useState<AccountId>('reviewer');
  const [visit, setVisit] = useState(0);
  const latest = useRef(services);
  useEffect(() => {
    latest.current = services;
  }, [services]);

  // 会话编号属于原来的账号，换人以后不能留在地址里
  const leaveView = () => changeView({ session: null, filter: null }, 'replace');

  function signOut() {
    leaveView();
    services.requests.clear();
    forgetAccount(services.queryClient, account);
    // 会话缓存跟着账号创建，换一份新的就等于清空
    const sessions = {
      ...services.sessions,
      [account]: createSessionCache(services.log.api, account),
    };
    setServices({ ...services, sessions });
    setVisit(visit + 1);
  }

  function changeModes(patch: Partial<typeof modes>) {
    setModes({ ...modes, ...patch });
    Object.assign(teaching.modes, patch);
  }

  return (
    <QueryClientProvider client={services.queryClient}>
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
            <Choice
              label="演示账号"
              value={account}
              options={Object.fromEntries(
                accounts.map(({ id, name, role }) => [id, `${name} · ${role}`]),
              )}
              onChange={(next) => {
                leaveView();
                setAccount(next);
              }}
            />
            <button className="refresh" onClick={signOut}>
              退出后重新登录
            </button>
          </header>
          <section className="controls" aria-labelledby="controls-title">
            <div>
              <h2 id="controls-title">模拟响应</h2>
              <p className="meta">数据在本页内存里。设置对下一次请求生效。</p>
            </div>
            <Choice
              label="实现方式"
              value={implementation}
              options={implementations}
              onChange={setImplementation}
            />
            <Choice
              label="读取"
              value={modes.read}
              options={readModes}
              onChange={(read) => changeModes({ read })}
            />
            <Choice
              label="写入"
              value={modes.write}
              options={writeModes}
              onChange={(write) => changeModes({ write })}
            />
          </section>
          <Account
            key={`${account}-${visit}`}
            account={account}
            services={services}
            implementation={implementation}
            onWritten={(sessions) => {
              // 写入有结果时已经重新登录过：新的缓存读到的可能是写入以前的列表，再读一次
              const current = latest.current.sessions[account];
              if (current !== sessions) void current.refresh();
            }}
          />
          <RequestLogView log={services.log} />
        </main>
      </div>
    </QueryClientProvider>
  );
}

/** 一个账号的页面。正在看什么写在地址里，地址没有写筛选时用这个账号上次的 */
function Account({
  account,
  services,
  implementation,
  onWritten,
}: {
  account: AccountId;
  services: ReturnType<typeof createServices>;
  implementation: Implementation;
  onWritten: (sessions: SessionCache) => void;
}): ReactElement {
  const { session, filter } = useViewInUrl();
  const [saved, setSaved] = useState(() => loadFilter(account));
  const view = {
    api: services.log.api,
    account,
    filter: filter ?? saved,
    onFilter: (next: SessionFilter) => {
      changeView({ filter: next }, 'replace');
      setSaved(next);
      saveFilter(account, next);
    },
    selected: session,
    // 打开会话算一次访问，按后退能回到上一个
    onSelect: (id: string) => changeView({ session: id }, 'push'),
  };
  return implementation === 'query' ? (
    <QueryWorkspace {...view} />
  ) : (
    <HandwrittenWorkspace
      {...view}
      sessions={services.sessions[account]}
      requests={services.requests}
      onWritten={onWritten}
    />
  );
}

function RequestLogView({ log }: { log: RequestLog }): ReactElement {
  const entries = useSyncExternalStore(log.subscribe, log.getEntries);
  return (
    <section className="log" aria-labelledby="log-title">
      <h2 id="log-title">请求记录</h2>
      <ol>
        {entries.map((entry) => (
          <li key={entry.id} data-result={entry.result}>
            #{entry.id} {entry.label} · {entry.result}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<string, string>;
  onChange: (value: T) => void;
}): ReactElement {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {Object.entries(options).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
