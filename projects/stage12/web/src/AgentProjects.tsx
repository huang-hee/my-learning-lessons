import { useEffect, useId, useRef, useState } from 'react';
import type {
  Stage12AgentConfig,
  Stage12AgentProject,
  Stage12AgentProjectSummary,
} from '@mll/contracts';
import { ApiError, type G7Api } from './api';
import { ProjectBadge, ProjectComparison, ProjectConfig, ProjectDetails } from './ProjectVersions';
import {
  agentToolIds,
  agentTools,
  sameAgentConfig,
  useProjectCatalog,
  useProjectDetail,
} from './projectCatalog';
import './projects.css';

type ProjectsApi = Pick<
  G7Api,
  | 'listProjects'
  | 'getProject'
  | 'createProject'
  | 'saveDraft'
  | 'publishProject'
  | 'rollbackProject'
>;
type View =
  | { type: 'list' | 'detail' | 'new' | 'edit' | 'publish' }
  | { type: 'version' | 'rollback'; version: number };
type Editor = {
  name: string;
  config: Stage12AgentConfig;
  baseline: Stage12AgentConfig;
  revision: number | null;
};
type Operation = '创建项目' | '保存草稿' | '发布版本' | '回退版本';
type Failure = { action: Operation; status?: number; reason?: unknown; message?: string };

const emptyConfig: Stage12AgentConfig = { instructions: '', tools: [] };

function inputError(value: string, limit: number) {
  const text = value.trim();
  if (!text.isWellFormed()) return '包含无法识别的字符。';
  return Array.from(text).length > limit ? `最多输入 ${limit} 个字符。` : '';
}

function ProjectEditor({
  editor,
  isNew,
  disabled,
  canSave,
  busy,
  update,
  save,
  cancel,
}: {
  editor: Editor;
  isNew: boolean;
  disabled: boolean;
  canSave: boolean;
  busy: boolean;
  update: (editor: Editor) => void;
  save: () => void;
  cancel: () => void;
}) {
  const { name, config } = editor;
  const nameError = inputError(name, 48);
  const instructionsError = inputError(config.instructions, 2000);
  const nameMessage = useId();
  const instructionsMessage = useId();
  const valid = canSave && !nameError && !instructionsError;
  return (
    <form
      className="panel project-panel project-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !disabled) save();
      }}
    >
      <fieldset disabled={disabled}>
        {isNew ? (
          <label className="project-field">
            <span>项目名称</span>
            <input
              value={name}
              required
              aria-invalid={!!nameError}
              aria-describedby={nameError ? nameMessage : undefined}
              onChange={(event) => update({ ...editor, name: event.currentTarget.value })}
            />
            {nameError && <small id={nameMessage}>{nameError}</small>}
          </label>
        ) : (
          <h2>{name}</h2>
        )}
        <label className="project-field">
          <span>运行指令</span>
          <textarea
            rows={4}
            value={config.instructions}
            required
            aria-invalid={!!instructionsError}
            aria-describedby={instructionsError ? instructionsMessage : undefined}
            onChange={(event) =>
              update({ ...editor, config: { ...config, instructions: event.currentTarget.value } })
            }
          />
          {instructionsError && <small id={instructionsMessage}>{instructionsError}</small>}
        </label>
        <fieldset className="project-tools">
          <legend>可用工具</legend>
          <div>
            {agentToolIds.map((tool) => (
              <label key={tool}>
                <input
                  type="checkbox"
                  checked={config.tools.includes(tool)}
                  onChange={(event) =>
                    update({
                      ...editor,
                      config: {
                        ...config,
                        tools: event.currentTarget.checked
                          ? [...config.tools, tool]
                          : config.tools.filter((item) => item !== tool),
                      },
                    })
                  }
                />
                {agentTools[tool]}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="muted">保存笔记仍需人工审批。保存草稿后，可单独发布生效。</p>
      </fieldset>
      <div className="actions">
        <button className="primary" type="submit" disabled={!valid || disabled}>
          {busy ? '正在保存…' : isNew ? '创建项目' : '保存草稿'}
        </button>
        <button type="button" disabled={busy} onClick={cancel}>
          取消
        </button>
      </div>
    </form>
  );
}

function FailureMessage({ failure, reload }: { failure: Failure; reload: () => void }) {
  const quota = failure.reason === 'quota_exceeded';
  const duplicate = failure.status === 409 && failure.action === '创建项目' && !quota;
  const conflict = failure.status === 409 && !duplicate && !quota;
  const alreadyActive = failure.reason === 'already_active';
  const description = quota
    ? `${failure.message}。`
    : alreadyActive
      ? '目标配置已经生效。重新加载以查看当前版本和发布历史。'
      : conflict
        ? '重新加载后核对最新草稿和生效版本。未提交的输入会保留。'
        : duplicate
          ? '当前工作区已有同名项目。请更换名称，或重新加载以核对结果。'
          : failure.status === 403
            ? '当前权限不支持此操作。请重新加载权限。'
            : '可以重试刚才的操作，或重新加载以核对结果。';
  return (
    <div className="project-notice" data-tone="error" role="alert">
      <strong>
        {conflict && !alreadyActive ? '项目有更新，请重新核对' : `${failure.action}失败`}
      </strong>
      <p>{description}</p>
      <button type="button" onClick={reload}>
        重新加载
      </button>
    </div>
  );
}

export function AgentProjects({
  api,
  workspaceId,
  initialProjectId,
  scopeLabel,
  onUseProject,
  onDirtyChange,
}: {
  api: ProjectsApi;
  workspaceId: string;
  initialProjectId?: string;
  scopeLabel?: string;
  onUseProject?: (projectId: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { catalog, replace, reload } = useProjectCatalog(api, workspaceId);
  const [view, setView] = useState<View>({ type: initialProjectId ? 'detail' : 'list' });
  const [selectedId, setSelectedId] = useState(initialProjectId ?? '');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState('');
  const writeRequest = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const projects = catalog.status === 'loaded' ? catalog.projects : [];
  const canWrite = catalog.status === 'loaded' && catalog.canWrite;
  const listing = view.type === 'list' || view.type === 'detail';
  const selectedProject = projects.find((item) => item.id === selectedId);
  const project = selectedProject ?? (listing ? projects[0] : undefined);
  const {
    detail,
    failed,
    setDetail,
    reload: reloadDetail,
  } = useProjectDetail(api, project, replace);
  const active = project?.active ?? undefined;
  const version =
    'version' in view ? detail?.versions.find((item) => item.version === view.version) : undefined;
  const dirty =
    !!editor &&
    !discard &&
    ((view.type === 'new' && !!editor.name) || !sameAgentConfig(editor.config, editor.baseline));
  const protect = dirty || discard || busy;
  const editorStale = !!editor && editor.revision !== null && editor.revision !== project?.revision;
  const blocked =
    failure?.status === 403 || (failure?.status === 409 && failure.action !== '创建项目');

  useEffect(() => {
    onDirtyChange?.(protect);
  }, [onDirtyChange, protect]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => () => writeRequest.current?.abort(), []);
  useEffect(() => {
    if (view.type !== 'list' || discard) heading.current?.focus();
  }, [discard, view.type]);

  function open(next: View) {
    setView(next);
    setNotice('');
    setFailure(null);
  }

  function startEditor(item?: Stage12AgentProjectSummary) {
    setEditor({
      name: item?.name ?? '',
      config: item?.draft ?? emptyConfig,
      baseline: item?.draft ?? emptyConfig,
      revision: item?.revision ?? null,
    });
    if (item) setSelectedId(item.id);
    open({ type: item ? 'edit' : 'new' });
  }

  function leaveEditor() {
    setDiscard(false);
    setEditor(null);
    open({ type: view.type === 'new' ? 'list' : 'detail' });
  }

  function refresh() {
    setFailure(null);
    setNotice('');
    if (!editor) setView({ type: selectedId ? 'detail' : 'list' });
    reload();
  }

  async function write(
    action: Operation,
    handle: (signal: AbortSignal) => Promise<Stage12AgentProject>,
    success: (item: Stage12AgentProject) => string,
  ) {
    if (writeRequest.current) return;
    const controller = new AbortController();
    writeRequest.current = controller;
    setBusy(true);
    setFailure(null);
    try {
      const result = await handle(controller.signal);
      if (controller.signal.aborted) return;
      replace(result);
      setDetail(result);
      setSelectedId(result.id);
      setEditor(null);
      setView({ type: 'detail' });
      setNotice(success(result));
    } catch (error) {
      if (!controller.signal.aborted) {
        const apiError = error instanceof ApiError ? error : undefined;
        setFailure({
          action,
          status: apiError?.status,
          reason: apiError?.details?.reason,
          message: apiError?.message,
        });
      }
    } finally {
      writeRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function saveDraft(state: Editor) {
    const config = { ...state.config, instructions: state.config.instructions.trim() };
    const revision = state.revision;
    if (revision === null) {
      void write(
        '创建项目',
        (signal) => api.createProject(workspaceId, state.name.trim(), config, signal),
        () => '项目草稿已创建',
      );
    } else if (project && revision === project.revision) {
      void write(
        '保存草稿',
        (signal) => api.saveDraft(project.id, revision, config, signal),
        () => '草稿已保存',
      );
    }
  }

  const titles = {
    list: 'Agent 项目',
    detail: 'Agent 项目',
    new: '新建 Agent 项目',
    edit: '编辑草稿',
    publish: active ? '确认发布' : '发布首版',
    version: `版本 v${version?.version ?? ''}`,
    rollback: '确认回退',
  };

  return (
    <div className="view projects-view">
      {scopeLabel && <p className="muted project-scope">{scopeLabel}</p>}
      <div className="project-heading">
        <h1 ref={heading} tabIndex={-1}>
          {discard ? '离开编辑？' : titles[view.type]}
        </h1>
        {!discard && listing && canWrite && projects.length > 0 && (
          <button type="button" className="primary" onClick={() => startEditor()}>
            新建项目
          </button>
        )}
      </div>
      {discard ? (
        <section className="panel project-panel" aria-label="确认离开编辑">
          <p className="project-notice" data-tone="error">
            草稿还有未保存的修改。
          </p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => setDiscard(false)}>
              继续编辑
            </button>
            <button type="button" onClick={leaveEditor}>
              放弃修改
            </button>
          </div>
        </section>
      ) : (
        <>
          {notice && (
            <div className="project-notice" data-tone="success" role="status">
              <strong>{notice}</strong>
              <p>
                {notice === '草稿已保存' || notice === '项目草稿已创建'
                  ? '核对草稿后可发布为新版本。'
                  : '仅对新运行生效，历史和进行中的运行保持原版本。'}
              </p>
            </div>
          )}
          {failure && <FailureMessage failure={failure} reload={refresh} />}
          {catalog.status === 'loading' && <p role="status">正在加载 Agent 项目…</p>}
          {catalog.status === 'failed' && (
            <div className="project-notice" data-tone="error" role="alert">
              <p>无法加载 Agent 项目。</p>
              <button type="button" onClick={reload}>
                重试加载项目
              </button>
            </div>
          )}
          {catalog.status === 'loaded' && !canWrite && (
            <div className="project-notice" role="status">
              <strong>当前仅可查看</strong>
              <p>可以查阅项目与版本内容。编辑、发布和回退需要写入权限。</p>
            </div>
          )}
          {catalog.status === 'loaded' &&
            listing &&
            (projects.length === 0 ? (
              <section className="panel project-panel">
                <h2>还没有 Agent 项目</h2>
                {canWrite && (
                  <>
                    <p className="muted">创建项目，设置运行指令和可用工具，再发布首个版本。</p>
                    <div className="actions">
                      <button type="button" className="primary" onClick={() => startEditor()}>
                        新建项目
                      </button>
                    </div>
                  </>
                )}
              </section>
            ) : (
              <div
                className="project-layout"
                data-detail={view.type === 'detail' && !!selectedProject}
              >
                <nav className="panel project-panel project-list" aria-label="项目列表">
                  <p className="muted">当前工作区</p>
                  {projects.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={item.id === project?.id || undefined}
                      onClick={() => {
                        setSelectedId(item.id);
                        open({ type: 'detail' });
                      }}
                    >
                      <strong>{item.name}</strong>
                      <ProjectBadge version={item.activeVersion} />
                    </button>
                  ))}
                </nav>
                {project && (
                  <div className="project-detail-column">
                    <button
                      className="project-mobile-back"
                      type="button"
                      onClick={() => open({ type: 'list' })}
                    >
                      项目列表
                    </button>
                    <ProjectDetails
                      project={project}
                      detail={detail}
                      detailFailed={failed}
                      reloadDetail={reloadDetail}
                      canWrite={canWrite}
                      edit={() => startEditor(project)}
                      compare={() => {
                        setSelectedId(project.id);
                        open({ type: 'publish' });
                      }}
                      showVersion={(value) => {
                        setSelectedId(project.id);
                        open({ type: 'version', version: value });
                      }}
                      useProject={onUseProject ? () => onUseProject(project.id) : undefined}
                    />
                  </div>
                )}
              </div>
            ))}
          {catalog.status === 'loaded' && editor && (
            <>
              {editorStale && project && (
                <section className="project-notice" aria-label="草稿更新冲突">
                  <strong>其他页面保存了新内容</strong>
                  <p>核对最新草稿。选择继续编辑时，会保留当前输入。</p>
                  <ProjectConfig config={project.draft} />
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditor({
                          ...editor,
                          baseline: project.draft,
                          revision: project.revision,
                        })
                      }
                    >
                      保留输入并继续编辑
                    </button>
                  )}
                </section>
              )}
              <ProjectEditor
                editor={editor}
                isNew={view.type === 'new'}
                disabled={busy || !canWrite || blocked}
                canSave={
                  dirty &&
                  !!editor.name.trim() &&
                  !!editor.config.instructions.trim() &&
                  !editorStale
                }
                busy={busy}
                update={setEditor}
                save={() => saveDraft(editor)}
                cancel={() => (dirty ? setDiscard(true) : leaveEditor())}
              />
            </>
          )}
          {project && view.type === 'publish' && (
            <section className="panel project-panel" aria-label="发布版本对比">
              <h2>{project.name}</h2>
              <ProjectComparison
                currentVersion={project.activeVersion}
                current={active}
                targetLabel="待发布草稿"
                target={project.draft}
              />
              <p>发布后仅影响新运行。使用保存笔记时仍需人工审批。</p>
              <div className="actions">
                {canWrite && (
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || blocked}
                    onClick={() =>
                      void write(
                        '发布版本',
                        (signal) => api.publishProject(project.id, project.revision, signal),
                        (result) => `v${result.activeVersion} 已发布`,
                      )
                    }
                  >
                    {busy ? '正在发布…' : '确认发布'}
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => startEditor(project)}>
                  返回编辑
                </button>
                <button type="button" disabled={busy} onClick={() => open({ type: 'detail' })}>
                  返回项目
                </button>
              </div>
            </section>
          )}
          {project && version && (view.type === 'version' || view.type === 'rollback') && (
            <section className="panel project-panel" aria-label="版本详情">
              <h2>{project.name}</h2>
              <ProjectComparison
                currentVersion={project.activeVersion}
                current={active}
                targetLabel={
                  active?.version === version.version
                    ? `已发布 v${version.version}`
                    : `历史 v${version.version}`
                }
                target={version}
              />
              {view.type === 'rollback' && <p>回退后仅对新运行生效。既有运行与草稿保持原样。</p>}
              <div className="actions">
                {canWrite && active?.version !== version.version && (
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || blocked}
                    onClick={() =>
                      view.type === 'version'
                        ? open({ type: 'rollback', version: version.version })
                        : void write(
                            '回退版本',
                            (signal) =>
                              api.rollbackProject(
                                project.id,
                                project.revision,
                                version.version,
                                signal,
                              ),
                            (result) => `已回退到 v${result.activeVersion}`,
                          )
                    }
                  >
                    {busy
                      ? '正在回退…'
                      : view.type === 'rollback'
                        ? '确认回退'
                        : `回退到 v${version.version}`}
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => open({ type: 'detail' })}>
                  返回项目
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
