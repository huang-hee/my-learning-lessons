import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, createApi } from './api';
import { AgentProjects } from './AgentProjects';
import { EnterpriseConnector } from './EnterpriseConnector';
import { ErrorBoundary } from './ErrorBoundary';
import { KnowledgeView } from './KnowledgeView';
import { ProjectPicker } from './ProjectPicker';
import { formatTime, RunView, statusLabel } from './RunView';
import { SyncCenter } from './SyncCenter';
import { TaskCenter } from './TaskCenter';
import { SpaceSwitcher } from './SpaceSwitcher';
import type { WorkspaceSelection } from './SpaceSwitcher';
import { displayInput } from './timeline';
import backIcon from './assets/back.svg';
import sidebarFileIcon from './assets/sidebar-file.svg';
import sessionsIcon from './assets/sessions.svg';
import permissionsIcon from './assets/permissions.svg';
import { recoveredRunId, travelInput, travelTitle, useWorkbench } from './useWorkbench';
import type { WorkbenchScope } from './useWorkbench';
import './styles.css';
import './workspace-shell.css';

type Workbench = ReturnType<typeof useWorkbench>;

const connections = {
  connecting: '正在连接',
  connected: '实时连接',
  reconnecting: '正在恢复连接',
  disconnected: '连接已中断',
};

export function Header({
  spaceControl,
  connection,
}: {
  spaceControl?: ReactNode;
  connection?: Workbench['connection'];
}) {
  return (
    <header
      className="topbar"
      aria-label="工作台顶栏"
      data-space-control={spaceControl ? '' : undefined}
    >
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <strong>Agent 工作台</strong>
        <span className="brand-description">企业运营</span>
      </div>
      {!spaceControl && <span className="mobile-workspace">运营工作区</span>}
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
      {spaceControl}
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
  openRecovered,
}: {
  failure: NonNullable<Workbench['failure']>;
  retry: () => void;
  changeToken: () => void;
  openRecovered: () => void;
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
  const recovered = Boolean(recoveredRunId(error));
  const title = auth
    ? '演示凭据无效或已过期'
    : denied
      ? '当前凭据无权执行此操作'
      : limited
        ? '操作过于频繁'
        : recovered
          ? '上一次提交已恢复'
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
        ) : recovered ? (
          <button type="button" onClick={openRecovered}>
            查看恢复的运行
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
  onDirtyChange,
}: {
  create: (title: string) => void;
  back: () => void;
  busy: boolean;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [title, setTitle] = useState(travelTitle);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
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
          onChange={(event) => {
            setTitle(event.currentTarget.value);
            onDirtyChange(event.currentTarget.value !== travelTitle);
          }}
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

function Compose({
  app,
  initialInput,
  initialProjectId = '',
  onDirtyChange,
  onStarted,
}: {
  app: Workbench;
  initialInput?: string;
  initialProjectId?: string;
  onDirtyChange: (dirty: boolean) => void;
  onStarted: () => void;
}) {
  const initial = initialInput ?? (app.session?.title === travelTitle ? travelInput : '');
  const [draft, setDraft] = useState(initial);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [validProject, setValidProject] = useState(!initialProjectId);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  function editDraft(value: string) {
    setDraft(value);
    onDirtyChange(value !== initial || projectId !== initialProjectId);
  }

  return (
    <div className="view">
      <h1>{app.session?.title}</h1>
      <form
        className="entry-form compose-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (validProject && draft.trim()) {
            app.startRun(draft.trim(), projectId || undefined, onStarted);
          }
        }}
      >
        <ProjectPicker
          api={app.api}
          workspaceId={app.workspaceId}
          value={projectId}
          disabled={app.busy}
          onSelectionValidityChange={setValidProject}
          onChange={(value) => {
            setProjectId(value);
            onDirtyChange(draft !== initial || value !== initialProjectId);
          }}
        />
        <label htmlFor="run-input">任务内容</label>
        <textarea
          id="run-input"
          rows={4}
          value={draft}
          onChange={(event) => editDraft(event.currentTarget.value)}
          placeholder="输入要核对的问题或要执行的任务"
          required
        />
        <div className="actions full-mobile">
          <button
            type="submit"
            className="primary"
            disabled={app.busy || !validProject || !draft.trim()}
          >
            发起运行
          </button>
          {draft !== travelInput && (
            <button type="button" disabled={app.busy} onClick={() => editDraft(travelInput)}>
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
  hasProject,
  openProjects,
  openSession,
  openTasks,
  openEnterprise,
  openSync,
}: {
  app: Workbench;
  workspace: string;
  hasProject: boolean;
  openProjects: () => void;
  openSession: (sessionId: string) => void;
  openTasks: () => void;
  openEnterprise: () => void;
  openSync: () => void;
}) {
  return (
    <div className="view list-view">
      <h1>{workspace}</h1>
      <p className="muted">
        {hasProject
          ? '已选 Agent 项目。打开或新建会话后即可发起运行。'
          : '从会话发起任务，查看审批和运行进度。'}
      </p>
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
          onClick={openProjects}
        >
          Agent 项目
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
                <button type="button" disabled={app.busy} onClick={() => openSession(session.id)}>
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

function LeaveDraft({ stay, leave }: { stay: () => void; leave: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="enterprise-dialog"
      aria-labelledby="leave-draft-heading"
      onCancel={(event) => {
        event.preventDefault();
        stay();
      }}
    >
      <h2 id="leave-draft-heading">离开编辑？</h2>
      <p>草稿还有未保存的修改。</p>
      <div className="actions">
        <button type="button" autoFocus onClick={stay}>
          继续编辑
        </button>
        <button type="button" onClick={leave}>
          放弃修改并离开
        </button>
      </div>
    </dialog>
  );
}

type SelectedSpace = WorkbenchScope & { focusSwitcher?: boolean };

function WorkbenchScreen({
  token,
  selection,
  setSelection,
  resetToken,
}: {
  token: string;
  selection?: SelectedSpace;
  setSelection: (scope: SelectedSpace) => void;
  resetToken: () => void;
}) {
  const [tenantAccess, setTenantAccess] = useState<'loading' | 'ready' | 'empty'>(
    selection ? 'ready' : 'loading',
  );
  const app = useWorkbench(token, selection, tenantAccess === 'ready');
  const createApiForTenant = useCallback(
    (tenantId?: string) => createApi(token, undefined, tenantId),
    [token],
  );
  const taskCenter = useRef<{ returnToList: () => void }>(null);
  const activeWorkspace = app.workspaces?.find(({ id }) => id === app.workspaceId);
  const workspace = activeWorkspace?.name ?? '运营工作区';
  const { session, page, run } = app;
  const [projectDirty, setProjectDirty] = useState(false);
  const [composeDirty, setComposeDirty] = useState(false);
  const [noteDirty, setNoteDirty] = useState(false);
  const [knowledgeDirty, setKnowledgeDirty] = useState(false);
  const [taskDirty, setTaskDirty] = useState(false);
  const [enterpriseDirty, setEnterpriseDirty] = useState(false);
  const [navigation, setNavigation] = useState<() => void>();
  const [nextProject, setNextProject] = useState('');
  const [focusedProject, setFocusedProject] = useState('');
  const [defaultTenant, setDefaultTenant] = useState<{ id: string; name: string }>();
  const projects = page === 'projects';
  const knowledge = page === 'knowledge' || (page === 'run' && Boolean(run?.knowledgePlan));
  const tasks = page === 'tasks';
  const enterprise = page === 'enterprise';
  const sync = page === 'sync';
  const operations = tasks || enterprise || sync;
  const pageUnsaved =
    (projects && projectDirty) || composeDirty || (sync && noteDirty) || knowledgeDirty;
  // 任务和企业表单在页面之间切换时保留，离开工作区才会丢失。
  const hasUnsaved = pageUnsaved || taskDirty || enterpriseDirty;
  const tenantId = selection?.tenantId ?? defaultTenant?.id;
  const tenantName = selection?.tenantName ?? defaultTenant?.name;

  useEffect(() => {
    if (selection) return;
    const controller = new AbortController();
    void createApiForTenant()
      .listTenants(controller.signal)
      .then(({ tenants, defaultTenantId }) => {
        if (controller.signal.aborted) return;
        const preferred = tenants.find(({ id }) => id === defaultTenantId);
        if (preferred) {
          setDefaultTenant(preferred);
          setTenantAccess('ready');
        } else if (tenants[0]) {
          const { id, name } = tenants[0];
          setSelection({ tenantId: id, tenantName: name, selectionHeader: id });
        } else {
          setTenantAccess('empty');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setTenantAccess('ready');
      });
    return () => controller.abort();
  }, [createApiForTenant, selection, setSelection]);

  useEffect(() => {
    if (!hasUnsaved) return;
    function warnOnClose(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warnOnClose);
    return () => window.removeEventListener('beforeunload', warnOnClose);
  }, [hasUnsaved]);

  function navigate(next: () => void, unsaved = pageUnsaved) {
    if (unsaved) setNavigation(() => next);
    else next();
  }

  function goTo(next: Workbench['page']) {
    if (page === next && !session) return;
    navigate(() => {
      if (next !== 'list') setNextProject('');
      if (next === 'projects') setFocusedProject('');
      app.selectSession('', next);
    });
  }

  function openSession(id: string) {
    navigate(() => app.selectSession(id, nextProject ? 'compose' : 'run'));
  }

  const back = () => goTo('list');
  const changeToken = () => navigate(resetToken, hasUnsaved);
  const openKnowledge = () => goTo('knowledge');
  const openEnterprise = () => goTo('enterprise');
  const openSync = () => goTo('sync');
  const openProjects = () => goTo('projects');
  const openTasks = () => {
    if (!taskDirty) taskCenter.current?.returnToList();
    goTo('tasks');
  };

  async function switchSpace(next: WorkspaceSelection, signal: AbortSignal) {
    const selectionHeader = next.tenantId === next.defaultTenantId ? undefined : next.tenantId;
    const sessions = await createApiForTenant(selectionHeader).listSessions(
      next.workspace.id,
      signal,
    );
    signal.throwIfAborted();
    setSelection({
      tenantId: next.tenantId,
      tenantName: next.tenantName,
      selectionHeader,
      workspace: next.workspace,
      sessions,
      focusSwitcher: true,
    });
  }

  const switcherProps = {
    createApiForTenant,
    workspace: activeWorkspace,
    tenantId,
    tenantName,
    onSwitch: switchSpace,
    hasUnsaved,
    disabled: app.busy || (app.gettingWorkspaces && tenantAccess !== 'empty'),
  };

  return (
    <div
      className={`shell${knowledge ? ' knowledge-shell' : ''}${operations ? ' task-shell' : ''}`}
    >
      <Header
        connection={session ? app.connection : undefined}
        spaceControl={<SpaceSwitcher {...switcherProps} autoFocus={selection?.focusSwitcher} />}
      />
      <div className="workspace-layout">
        <aside className="sidebar" aria-label="工作区">
          <nav aria-label="工作区导航">
            <button
              type="button"
              aria-current={
                page === 'permissions' || knowledge || operations || projects ? undefined : 'page'
              }
              disabled={app.busy}
              onClick={back}
            >
              {!operations && <img alt="" src={sessionsIcon} />} 会话与运行
            </button>
            <button
              type="button"
              aria-current={projects ? 'page' : undefined}
              disabled={app.busy || !app.workspaceId}
              onClick={openProjects}
            >
              Agent 项目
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
              onClick={() => goTo('permissions')}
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
                    onClick={() => openSession(item.id)}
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
          {tenantName && !projects && (
            <p className="workbench-location workbench-location-mobile muted">
              {page === 'list' ? tenantName : `${tenantName} / ${workspace}`}
            </p>
          )}
          {(knowledge || operations) && (
            <button
              type="button"
              className="mobile-only knowledge-quiet back"
              disabled={app.busy}
              onClick={back}
            >
              返回工作台
            </button>
          )}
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
              openRecovered={() =>
                navigate(() => {
                  setComposeDirty(false);
                  app.openRecoveredRun();
                })
              }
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
          {tenantAccess === 'empty' && page === 'list' && (
            <section className="panel view">
              <h1>暂无可访问的租户</h1>
              <p className="muted">可以更换演示凭据，或从切换入口重新查看可用空间。</p>
              <button type="button" onClick={changeToken}>
                更换演示凭据
              </button>
            </section>
          )}
          {tenantAccess !== 'empty' && app.gettingWorkspaces && (
            <p role="status">正在加载工作区…</p>
          )}
          {page === 'list' && !app.gettingWorkspaces && app.workspaces && (
            <SessionList
              app={app}
              workspace={workspace}
              hasProject={Boolean(nextProject)}
              openProjects={openProjects}
              openSession={openSession}
              openTasks={openTasks}
              openEnterprise={openEnterprise}
              openSync={openSync}
            />
          )}
          {projects && app.workspaceId && (
            <ErrorBoundary area="Agent 项目">
              <AgentProjects
                api={app.api}
                workspaceId={app.workspaceId}
                scopeLabel={tenantName ? `${tenantName} / ${workspace}` : workspace}
                initialProjectId={focusedProject}
                onDirtyChange={setProjectDirty}
                onUseProject={(projectId) =>
                  navigate(() => {
                    setNextProject(projectId);
                    app.selectSession('', 'list');
                  })
                }
              />
            </ErrorBoundary>
          )}
          {page === 'knowledge' && app.workspaceId && (
            <ErrorBoundary key={app.workspaceId} area="知识库">
              <KnowledgeView
                api={app.api}
                workspaceId={app.workspaceId}
                submitting={app.busy}
                submitRun={app.startKnowledgeRun}
                onDirtyChange={setKnowledgeDirty}
              />
            </ErrorBoundary>
          )}
          {app.workspaceId && (
            <div hidden={!tasks}>
              <ErrorBoundary key={app.workspaceId} area="任务中心">
                <TaskCenter
                  ref={taskCenter}
                  api={app.api}
                  workspaceId={app.workspaceId}
                  active={tasks}
                  changeToken={changeToken}
                  onDirtyChange={setTaskDirty}
                />
              </ErrorBoundary>
            </div>
          )}
          {app.workspaceId && (
            <div hidden={!enterprise}>
              <ErrorBoundary key={app.workspaceId} area="企业连接器">
                <EnterpriseConnector
                  api={app.api}
                  workspaceId={app.workspaceId}
                  active={enterprise}
                  back={back}
                  changeToken={changeToken}
                  onDirtyChange={setEnterpriseDirty}
                />
              </ErrorBoundary>
            </div>
          )}
          {sync && app.workspaceId && (
            <ErrorBoundary key={app.workspaceId} area="同步与演练">
              <SyncCenter
                api={app.api}
                workspaceId={app.workspaceId}
                openEnterprise={openEnterprise}
                changeToken={changeToken}
                onUnsavedChange={setNoteDirty}
              />
            </ErrorBoundary>
          )}
          {page === 'permissions' && (
            <div className="view">
              <h1>平台与权限</h1>
              <section className="panel">
                <h2>当前连接</h2>
                <p>
                  {workspace} · {session ? connections[app.connection.status] : '未订阅会话'}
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
            <CreateSession
              create={app.createSession}
              back={back}
              busy={app.busy}
              onDirtyChange={setComposeDirty}
            />
          )}
          {(page === 'compose' || page === 'edit') && session && (
            <Compose
              key={`${session.id}:${page}`}
              app={app}
              initialInput={page === 'edit' ? run?.input : undefined}
              initialProjectId={page === 'edit' ? run?.agentSnapshot?.projectId : nextProject}
              onDirtyChange={setComposeDirty}
              onStarted={() => setNextProject('')}
            />
          )}
          {page === 'run' && session && (
            <>
              <RunHistory app={app} />
              {run && app.historyError && (
                <p className="muted" role="status">
                  这次运行的记录读取失败：{app.historyError.message}
                  {app.historyError.retrying ? '，正在重试。' : '，可以重新打开会话再试。'}
                </p>
              )}
              {run && composeDirty && (
                <div className="panel network" role="status">
                  <div>
                    <strong>会话有新的运行</strong>
                    <p className="muted">正在填写的内容会保留，可以先提交，或查看新的运行。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(() => {
                        setComposeDirty(false);
                        app.selectRun(run.id);
                      })
                    }
                  >
                    查看运行
                  </button>
                </div>
              )}
              {run && !composeDirty ? (
                <ErrorBoundary key={run.id} area="运行记录">
                  <RunView
                    title={run.knowledgePlan ? '保存核对笔记' : session.title}
                    run={run}
                    events={app.events}
                    busy={app.busy}
                    decide={(id, decision) => app.decide(id, decision)}
                    cancel={() => app.cancel()}
                    retry={() => app.retryRun()}
                    compose={(edit) => {
                      setNextProject('');
                      app.setPage(edit ? 'edit' : 'compose');
                    }}
                    viewProject={(projectId) => {
                      setNextProject('');
                      setFocusedProject(projectId);
                      app.selectSession('', 'projects');
                    }}
                    knowledge={{ api: app.api, workspaceId: app.workspaceId, back: openKnowledge }}
                  />
                </ErrorBoundary>
              ) : app.runsStatus === 'loaded' ? (
                <Compose
                  key={session.id}
                  app={app}
                  initialProjectId={nextProject}
                  onDirtyChange={setComposeDirty}
                  onStarted={() => {
                    setNextProject('');
                    setComposeDirty(false);
                  }}
                />
              ) : app.runsStatus === 'failed' ? (
                <p className="muted">无法加载运行记录。</p>
              ) : (
                <p role="status">正在加载运行…</p>
              )}
            </>
          )}
        </main>
      </div>
      {navigation && (
        <LeaveDraft
          stay={() => setNavigation(undefined)}
          leave={() => {
            setNavigation(undefined);
            navigation();
          }}
        />
      )}
    </div>
  );
}

export function App({ initialToken = '' }: { initialToken?: string }) {
  const [token, setToken] = useState(initialToken);
  const [selection, setSelection] = useState<SelectedSpace>();
  return token ? (
    <WorkbenchScreen
      key={JSON.stringify([selection?.tenantId, selection?.workspace?.id])}
      token={token}
      selection={selection}
      setSelection={setSelection}
      resetToken={() => {
        setSelection(undefined);
        setToken('');
      }}
    />
  ) : (
    <Connect submit={setToken} />
  );
}
