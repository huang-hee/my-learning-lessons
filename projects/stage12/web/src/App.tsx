import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { EnterpriseConnector } from './EnterpriseConnector';
import { KnowledgeView } from './KnowledgeView';
import { formatTime, RunView, statusLabel } from './RunView';
import { SyncCenter } from './SyncCenter';
import { TaskCenter } from './TaskCenter';
import { displayInput } from './timeline';
import backIcon from './assets/back.svg';
import sidebarFileIcon from './assets/sidebar-file.svg';
import sessionsIcon from './assets/sessions.svg';
import permissionsIcon from './assets/permissions.svg';
import { travelInput, travelTitle, useWorkbench } from './useWorkbench';
import './styles.css';

type Workbench = ReturnType<typeof useWorkbench>;

const connections = {
  connecting: '正在连接',
  connected: '实时连接',
  reconnecting: '正在恢复连接',
  disconnected: '连接已中断',
};

export function Header({
  workspace = '运营工作区',
  connection,
  back,
  busy = false,
}: {
  workspace?: string;
  connection?: Workbench['connection'];
  back?: () => void;
  busy?: boolean;
}) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <strong>Agent 工作台</strong>
        <span className="brand-description">企业运营</span>
      </div>
      {back ? (
        <button
          type="button"
          className="mobile-only knowledge-quiet"
          disabled={busy}
          onClick={back}
        >
          返回工作台
        </button>
      ) : (
        <span className="mobile-workspace">{workspace}</span>
      )}
      {connection ? (
        <span className="connection-pill" data-status={connection.status} role="status">
          <span aria-hidden="true" />
          {connections[connection.status]}
        </span>
      ) : (
        <span className="connection-pill">
          <span aria-hidden="true" />
          本地演示
        </span>
      )}
    </header>
  );
}

function Connect({ submit }: { submit: (token: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <div className="shell">
      <Header />
      <main className="admission panel view">
        <h1>进入运营工作区</h1>
        <p className="muted">输入启动工作台时生成的本地演示凭据。</p>
        <form
          className="entry-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) submit(value.trim());
          }}
        >
          <label htmlFor="admission-token">演示凭据</label>
          <input
            id="admission-token"
            type="password"
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            autoComplete="off"
            required
          />
          <div className="actions">
            <button className="primary" type="submit">
              连接工作区
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}

function Incident({
  failure,
  retry,
  changeToken,
}: {
  failure: NonNullable<Workbench['failure']>;
  retry: () => void;
  changeToken: () => void;
}) {
  const { error, retryAt } = failure;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (retryAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryAt) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const api = error instanceof ApiError ? error : null;
  const denied = api?.status === 403;
  const auth = api?.status === 401;
  const limited = api?.status === 429;
  const title = auth
    ? '演示凭据无效或已过期'
    : denied
      ? '当前凭据无权执行此操作'
      : limited
        ? '操作过于频繁'
        : '操作未完成';
  return (
    <section className="panel incident" role="alert">
      <strong>{title}</strong>
      {limited ? (
        <p>{seconds > 0 ? `请等待 ${seconds} 秒后重试。` : '可以重试刚才的操作。'}</p>
      ) : (
        !auth && !denied && <p>{api?.message ?? '暂时无法连接工作台，请重试。'}</p>
      )}
      {api?.requestId && <small>请求编号 {api.requestId}</small>}
      <div className="actions">
        {auth || denied ? (
          <button type="button" onClick={changeToken}>
            更换演示凭据
          </button>
        ) : (
          <button type="button" disabled={seconds > 0} onClick={retry}>
            重试
          </button>
        )}
      </div>
    </section>
  );
}

function CreateSession({
  create,
  back,
  busy,
}: {
  create: (title: string) => void;
  back: () => void;
  busy: boolean;
}) {
  const [title, setTitle] = useState(travelTitle);
  return (
    <div className="view">
      <h1>新建会话</h1>
      <p className="muted">为本次工作起一个便于查找的名称。</p>
      <form
        className="entry-form session-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim()) create(title.trim());
        }}
      >
        <label htmlFor="session-title">会话名称</label>
        <input
          id="session-title"
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          required
          maxLength={120}
        />
        <div className="actions">
          <button type="submit" className="primary" disabled={busy || !title.trim()}>
            创建会话
          </button>
          <button type="button" disabled={busy} onClick={back}>
            返回
          </button>
        </div>
      </form>
    </div>
  );
}

function Compose({ app, initialInput }: { app: Workbench; initialInput?: string }) {
  const [draft, setDraft] = useState(
    initialInput ?? (app.session?.title === travelTitle ? travelInput : ''),
  );
  return (
    <div className="view">
      <h1>{app.session?.title}</h1>
      <form
        className="entry-form compose-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) app.startRun(draft.trim());
        }}
      >
        <label htmlFor="run-input">任务内容</label>
        <textarea
          id="run-input"
          rows={4}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          placeholder="输入要核对的问题或要执行的任务"
          required
        />
        <div className="actions full-mobile">
          <button type="submit" className="primary" disabled={app.busy || !draft.trim()}>
            发起运行
          </button>
          {draft !== travelInput && (
            <button type="button" disabled={app.busy} onClick={() => setDraft(travelInput)}>
              填入差旅示例
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function SessionList({
  app,
  workspace,
  openTasks,
  openEnterprise,
  openSync,
}: {
  app: Workbench;
  workspace: string;
  openTasks: () => void;
  openEnterprise: () => void;
  openSync: () => void;
}) {
  return (
    <div className="view list-view">
      <h1>{workspace}</h1>
      <p className="muted">从会话发起任务，查看审批和运行进度。</p>
      {app.workspaces && app.workspaces.length > 1 && (
        <label className="workspace-select">
          工作区
          <select
            value={app.workspaceId}
            disabled={app.busy}
            onChange={(event) => app.selectWorkspace(event.currentTarget.value)}
          >
            {app.workspaces.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="actions list-actions">
        <button
          type="button"
          className="primary"
          disabled={app.busy || !app.workspaceId}
          onClick={app.openNewSession}
        >
          新建会话
        </button>
        <button type="button" disabled={app.busy || !app.workspaceId} onClick={app.startTravel}>
          {app.busy ? '正在发起演示…' : '演示差旅审批'}
        </button>
        <button
          className="mobile-only"
          type="button"
          disabled={app.busy || !app.workspaceId}
          onClick={openTasks}
        >
          任务中心
        </button>
        <button
          className="mobile-only"
          type="button"
          disabled={app.busy || !app.workspaceId}
          onClick={openEnterprise}
        >
          企业连接器
        </button>
        <button
          className="mobile-only"
          type="button"
          disabled={app.busy || !app.workspaceId}
          onClick={openSync}
        >
          同步与演练
        </button>
      </div>
      <section className="session-list" aria-labelledby="sessions">
        <header className="section-heading">
          <h2 id="sessions">最近会话</h2>
          <small>{app.sessions.length} 条会话记录</small>
        </header>
        {app.sessionsLoading ? (
          <p className="muted" role="status">
            正在加载会话…
          </p>
        ) : app.sessions.length === 0 ? (
          <p className="muted">
            {app.workspaceId ? '暂无会话。新建会话后即可发起任务。' : '此凭据暂无可用工作区。'}
          </p>
        ) : (
          <ul>
            {[...app.sessions].reverse().map((session) => (
              <li key={session.id}>
                <div>
                  <h3>{session.title}</h3>
                  <p className="muted">创建时间 {formatTime(session.createdAt)}</p>
                </div>
                <button
                  type="button"
                  disabled={app.busy}
                  onClick={() => app.selectSession(session.id)}
                >
                  打开会话<span className="sr-only"> {session.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <button
        className="mobile-only"
        type="button"
        disabled={app.busy || !app.workspaceId}
        onClick={() => app.selectSession('', 'knowledge')}
      >
        知识库
      </button>
      <button
        className="mobile-only"
        type="button"
        disabled={app.busy}
        onClick={() => app.setPage('permissions')}
      >
        平台与权限
      </button>
    </div>
  );
}

function RunHistory({ app }: { app: Workbench }) {
  if (app.sessionRuns.length < 2) return null;
  return (
    <label className="run-history">
      历史运行
      <select
        aria-label="历史运行"
        value={app.run?.id ?? ''}
        disabled={app.busy}
        onChange={(event) => app.selectRun(event.currentTarget.value)}
      >
        {[...app.sessionRuns].reverse().map((run) => (
          <option value={run.id} key={run.id}>
            {formatTime(run.createdAt)} {statusLabel[run.status]} ·{' '}
            {displayInput(run.input).slice(0, 36)}
          </option>
        ))}
      </select>
    </label>
  );
}

function WorkbenchScreen({ token, changeToken }: { token: string; changeToken: () => void }) {
  const app = useWorkbench(token);
  const taskCenter = useRef<{ returnToList: () => void }>(null);
  const workspace = app.workspaces?.find(({ id }) => id === app.workspaceId)?.name ?? '运营工作区';
  const scope = workspace === '运营中心' ? '运营工作区' : workspace;
  const back = () => app.selectSession('', 'list');
  const { session, page, run } = app;
  const openKnowledge = () => app.selectSession('', 'knowledge');
  const openEnterprise = () => app.selectSession('', 'enterprise');
  const openTasks = () => {
    taskCenter.current?.returnToList();
    if (page !== 'tasks') app.selectSession('', 'tasks');
  };
  const knowledge = page === 'knowledge' || (page === 'run' && Boolean(run?.knowledgePlan));
  const tasks = page === 'tasks';
  const enterprise = page === 'enterprise';
  const sync = page === 'sync';
  const openSync = () => app.selectSession('', 'sync');
  const operations = tasks || enterprise || sync;
  return (
    <div
      className={`shell${knowledge ? ' knowledge-shell' : ''}${operations ? ' task-shell' : ''}`}
    >
      <Header
        workspace={scope}
        connection={session ? app.connection : undefined}
        back={knowledge || operations ? back : undefined}
        busy={app.busy}
      />
      <div className="workspace-layout">
        <aside className="sidebar" aria-label="工作区">
          <h2>{scope}</h2>
          <p className="muted">差旅费用核对</p>
          <nav aria-label="工作区导航">
            <button
              type="button"
              aria-current={page === 'permissions' || knowledge || operations ? undefined : 'page'}
              disabled={app.busy}
              onClick={back}
            >
              {!operations && <img alt="" src={sessionsIcon} />} 会话与运行
            </button>
            <button
              type="button"
              aria-current={knowledge ? 'page' : undefined}
              disabled={app.busy || !app.workspaceId}
              onClick={openKnowledge}
            >
              知识库
            </button>
            <button
              type="button"
              aria-current={tasks ? 'page' : undefined}
              disabled={app.busy || !app.workspaceId}
              onClick={openTasks}
            >
              任务中心
            </button>
            <button
              type="button"
              aria-current={enterprise ? 'page' : undefined}
              disabled={app.busy || !app.workspaceId}
              onClick={openEnterprise}
            >
              企业连接器
            </button>
            <button
              type="button"
              aria-current={sync ? 'page' : undefined}
              disabled={app.busy || !app.workspaceId}
              onClick={openSync}
            >
              同步与演练
            </button>
            <button
              type="button"
              aria-current={page === 'permissions' ? 'page' : undefined}
              disabled={app.busy}
              onClick={() => app.setPage('permissions')}
            >
              {!operations && <img alt="" src={permissionsIcon} />} 平台与权限
            </button>
          </nav>
          {!knowledge && !operations && app.sessions.length > 0 && (
            <nav className="sidebar-sessions" aria-label="最近会话">
              <p className="muted">最近会话</p>
              {[...app.sessions]
                .reverse()
                .slice(0, 8)
                .map((item) => (
                  <button
                    type="button"
                    className="session-link"
                    aria-current={item.id === session?.id ? 'page' : undefined}
                    key={item.id}
                    disabled={app.busy}
                    onClick={() => app.selectSession(item.id)}
                  >
                    <span className="sidebar-title">
                      <img alt="" src={sidebarFileIcon} />
                      {item.title}
                    </span>
                    <small>
                      {formatTime(item.createdAt)}
                      {item.id === session?.id ? ' · 当前会话' : ''}
                    </small>
                    {run && item.id === session?.id && <small>{displayInput(run.input)}</small>}
                  </button>
                ))}
            </nav>
          )}
        </aside>
        <main className="main">
          {page !== 'list' && !knowledge && !operations && (
            <button type="button" className="mobile-only back" disabled={app.busy} onClick={back}>
              <img alt="" src={backIcon} /> 返回会话
            </button>
          )}
          {app.failure && (
            <Incident
              key={app.failure.retryAt}
              failure={app.failure}
              retry={app.retry}
              changeToken={changeToken}
            />
          )}
          {session &&
            (app.connection.status === 'disconnected' ||
              app.connection.status === 'reconnecting') &&
            !app.failure && (
              <div className="panel network" role="status">
                <div>
                  <strong>{connections[app.connection.status]}</strong>
                  <p className="muted">已收到的事件会保留，连接恢复后会继续接收。</p>
                </div>
                <button type="button" onClick={app.reconnect}>
                  重新连接
                </button>
              </div>
            )}
          {app.gettingWorkspaces && <p role="status">正在加载工作区…</p>}
          {page === 'list' && !app.gettingWorkspaces && app.workspaces && (
            <SessionList
              app={app}
              workspace={scope}
              openTasks={openTasks}
              openEnterprise={openEnterprise}
              openSync={openSync}
            />
          )}
          {page === 'knowledge' && app.workspaceId && (
            <KnowledgeView
              key={app.workspaceId}
              api={app.api}
              workspaceId={app.workspaceId}
              submitting={app.busy}
              submitRun={app.startKnowledgeRun}
            />
          )}
          {app.workspaceId && (
            <div hidden={!tasks}>
              <TaskCenter
                key={app.workspaceId}
                ref={taskCenter}
                api={app.api}
                workspaceId={app.workspaceId}
                active={tasks}
                changeToken={changeToken}
              />
            </div>
          )}
          {app.workspaceId && (
            <div hidden={!enterprise}>
              <EnterpriseConnector
                key={app.workspaceId}
                api={app.api}
                workspaceId={app.workspaceId}
                active={enterprise}
                back={back}
                changeToken={changeToken}
              />
            </div>
          )}
          {sync && app.workspaceId && (
            <SyncCenter
              key={app.workspaceId}
              api={app.api}
              workspaceId={app.workspaceId}
              openEnterprise={openEnterprise}
              changeToken={changeToken}
            />
          )}
          {page === 'permissions' && (
            <div className="view">
              <h1>平台与权限</h1>
              <section className="panel">
                <h2>当前连接</h2>
                <p>
                  {scope} · {session ? connections[app.connection.status] : '未订阅会话'}
                </p>
                <p className="muted">使用启动脚本生成的演示凭据发起任务和审批。</p>
              </section>
              <div className="actions">
                <button type="button" onClick={changeToken}>
                  更换演示凭据
                </button>
              </div>
            </div>
          )}
          {page === 'new' && (
            <CreateSession create={app.createSession} back={back} busy={app.busy} />
          )}
          {(page === 'compose' || page === 'edit') && session && (
            <Compose
              key={session.id}
              app={app}
              initialInput={page === 'edit' ? run?.input : undefined}
            />
          )}
          {page === 'run' && session && (
            <>
              <RunHistory app={app} />
              {run ? (
                <RunView
                  key={run.id}
                  title={run.knowledgePlan ? '保存核对笔记' : session.title}
                  run={run}
                  events={app.events}
                  busy={app.busy}
                  decide={(id, decision) => app.decide(id, decision)}
                  cancel={() => app.cancel()}
                  retry={() => app.retryRun()}
                  compose={(edit) => app.setPage(edit ? 'edit' : 'compose')}
                  knowledge={{ api: app.api, workspaceId: app.workspaceId, back: openKnowledge }}
                />
              ) : app.runsStatus === 'loaded' ? (
                <Compose key={session.id} app={app} />
              ) : app.runsStatus === 'failed' ? (
                <p className="muted">无法加载运行记录。</p>
              ) : (
                <p role="status">正在加载运行…</p>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export function App({ initialToken = '' }: { initialToken?: string }) {
  const [token, setToken] = useState(initialToken);
  return token ? (
    <WorkbenchScreen key={token} token={token} changeToken={() => setToken('')} />
  ) : (
    <Connect submit={setToken} />
  );
}
