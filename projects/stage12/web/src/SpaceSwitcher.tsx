import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Stage12Tenant, Stage12TenantListResponse } from '@mll/contracts';
import { ApiError } from './api';
import type { Workspace } from './api';
import './space-switcher.css';

type SpaceApi = {
  listTenants(signal?: AbortSignal): Promise<Stage12TenantListResponse>;
  listWorkspaces(signal?: AbortSignal): Promise<Workspace[]>;
  createWorkspace?(name: string, signal?: AbortSignal): Promise<Workspace>;
};

export type WorkspaceSelection = {
  defaultTenantId: string;
  tenantId: string;
  tenantName: string;
  workspace: Workspace;
};

type SpaceSwitcherProps = {
  createApiForTenant: (tenantId?: string) => SpaceApi;
  tenantId?: string;
  tenantName?: string;
  workspace?: Workspace;
  onSwitch: (selection: WorkspaceSelection, signal: AbortSignal) => void | Promise<void>;
  hasUnsaved?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
};

type Group = { tenant: Stage12Tenant; workspaces?: Workspace[]; failed?: boolean };
type CatalogRequest = {
  attempt: number;
  createApiForTenant: SpaceSwitcherProps['createApiForTenant'];
};
type Directory = CatalogRequest & { defaultTenantId: string; groups: Group[] };
type Action =
  | { kind: 'switch'; selection: WorkspaceSelection }
  | { kind: 'create'; tenant: Stage12Tenant; defaultTenantId: string; name: string };
type ActionFailure = { action: Action; status?: number; quota?: string };

function target(action: Action) {
  return action.kind === 'switch'
    ? `${action.selection.tenantName} / ${action.selection.workspace.name}`
    : `${action.tenant.name} / ${action.name}`;
}

function selector(tenantId: string, defaultTenantId: string) {
  return tenantId === defaultTenantId ? undefined : tenantId;
}

export function SpaceSwitcher({ autoFocus, disabled, ...props }: SpaceSwitcherProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const contextId = `${dialogId}-context`;
  const current = [props.tenantName, props.workspace?.name].filter(Boolean).join(' / ');

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="space-switcher-trigger"
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label="切换空间"
        aria-describedby={current ? contextId : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => setOpen(true)}
      >
        {current && (
          <span className="space-switcher-trigger-current" id={contextId} title={current}>
            {current}
          </span>
        )}
        <span className="space-switcher-trigger-label">切换空间</span>
      </button>
      {open &&
        createPortal(
          <SpacePicker
            {...props}
            id={dialogId}
            close={() => setOpen(false)}
            returnFocus={() => trigger.current?.focus()}
          />,
          document.body,
        )}
    </>
  );
}

function SpacePicker({
  createApiForTenant,
  tenantId,
  tenantName,
  workspace,
  onSwitch,
  hasUnsaved,
  id,
  close,
  returnFocus,
}: SpaceSwitcherProps & { id: string; close: () => void; returnFocus: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const [directory, setDirectory] = useState<Directory>();
  const [directoryFailure, setDirectoryFailure] = useState<CatalogRequest>();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [confirmation, setConfirmation] = useState<Action>();
  const [busy, setBusy] = useState<Action>();
  const [failure, setFailure] = useState<ActionFailure>();
  const active = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const headingId = `${id}-heading`;
  const inputId = `${id}-name`;
  const visible =
    directory?.attempt === attempt && directory.createApiForTenant === createApiForTenant
      ? directory
      : undefined;
  const directoryFailed =
    directoryFailure?.attempt === attempt &&
    directoryFailure.createApiForTenant === createApiForTenant;
  const currentTenantId = tenantId ?? visible?.defaultTenantId;
  const currentTenant = visible?.groups.find(({ tenant }) => tenant.id === currentTenantId)?.tenant;
  const current = [tenantName ?? currentTenant?.name, workspace?.name].filter(Boolean).join(' / ');
  const defaultTenantId = visible?.defaultTenantId;
  const canCreate =
    currentTenant?.canWrite &&
    defaultTenantId !== undefined &&
    !!createApiForTenant(selector(currentTenant.id, defaultTenantId)).createWorkspace;
  const normalized = name.trim();
  const validName =
    normalized.isWellFormed() && !!normalized && Array.from(normalized).length <= 48;
  const createdBeforeFailure = creating && failure?.action.kind === 'switch';
  const duplicateName =
    failure?.action.kind === 'create' && failure.status === 409 && !failure.quota;

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      if (node?.open) node.close();
    };
  }, []);

  useLayoutEffect(() => {
    const focus = confirmation
      ? keepEditing.current
      : creating && !busy && !createdBeforeFailure
        ? input.current
        : heading.current;
    focus?.focus({ preventScroll: true });
  }, [busy, confirmation, createdBeforeFailure, creating]);

  useEffect(() => () => active.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      try {
        const { tenants, defaultTenantId } = await createApiForTenant().listTenants(signal);
        if (signal.aborted) return;
        setDirectory({
          attempt,
          createApiForTenant,
          defaultTenantId,
          groups: tenants.map((tenant) => ({ tenant })),
        });
        for (const tenant of tenants) void loadGroup(tenant, defaultTenantId);
      } catch {
        if (!signal.aborted) setDirectoryFailure({ attempt, createApiForTenant });
      }
    }

    async function loadGroup(tenant: Stage12Tenant, defaultTenantId: string) {
      let group: Group;
      try {
        const api = createApiForTenant(selector(tenant.id, defaultTenantId));
        group = { tenant, workspaces: await api.listWorkspaces(signal) };
      } catch {
        group = { tenant, failed: true };
      }
      if (!signal.aborted) {
        setDirectory((current) =>
          current?.attempt === attempt && current.createApiForTenant === createApiForTenant
            ? {
                ...current,
                groups: current.groups.map((row) => (row.tenant.id === tenant.id ? group : row)),
              }
            : current,
        );
      }
    }

    void load();
    return () => controller.abort();
  }, [attempt, createApiForTenant]);

  function dismiss() {
    if (dialog.current?.open) dialog.current.close();
    close();
    returnFocus();
  }

  async function execute(action: Action) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setConfirmation(undefined);
    setFailure(undefined);
    setBusy(action);
    let retry = action;
    try {
      let selection: WorkspaceSelection;
      if (action.kind === 'create') {
        const { tenant, defaultTenantId, name } = action;
        const api = createApiForTenant(selector(tenant.id, defaultTenantId));
        if (!api.createWorkspace) throw new Error('当前租户无法新建工作区。');
        const workspace = await api.createWorkspace(name, signal);
        signal.throwIfAborted();
        selection = { defaultTenantId, tenantId: tenant.id, tenantName: tenant.name, workspace };
        retry = { kind: 'switch', selection };
      } else {
        selection = action.selection;
      }
      await onSwitch(selection, signal);
      if (!signal.aborted) dismiss();
    } catch (error) {
      if (!signal.aborted) {
        const apiError = error instanceof ApiError ? error : undefined;
        const quota = apiError?.details?.reason === 'quota_exceeded' ? apiError.message : undefined;
        setFailure({ action: retry, status: apiError?.status, quota });
      }
    } finally {
      if (!signal.aborted) {
        active.current = null;
        setBusy(undefined);
      }
    }
  }

  // 取消时新建工作区的请求可能已经成功，重新读取列表就能看到结果。
  function cancel() {
    active.current?.abort();
    active.current = null;
    setBusy(undefined);
    if (creating) setAttempt((value) => value + 1);
    setCreating(false);
    setName('');
  }

  function choose(action: Action) {
    if (hasUnsaved) setConfirmation(action);
    else void execute(action);
  }

  function returnToList() {
    if (failure) setAttempt((value) => value + 1);
    setCreating(false);
    setName('');
    setFailure(undefined);
  }

  const title = confirmation
    ? '离开编辑？'
    : busy
      ? '正在切换空间'
      : creating
        ? '新建工作区'
        : '切换空间';

  return (
    <dialog
      ref={dialog}
      id={id}
      aria-labelledby={headingId}
      className="space-picker"
      onCancel={(event) => {
        event.preventDefault();
        if (busy) cancel();
        else if (confirmation) dismiss();
        else if (creating) returnToList();
        else dismiss();
      }}
    >
      <div className="space-picker-head">
        <div>
          {current && <p className="space-picker-context">{current}</p>}
          <h2 ref={heading} id={headingId} tabIndex={-1}>
            {title}
          </h2>
        </div>
        {!confirmation && (
          <button type="button" onClick={busy ? cancel : creating ? returnToList : dismiss}>
            {busy ? '取消' : creating ? '返回' : '关闭'}
          </button>
        )}
      </div>

      {confirmation ? (
        <>
          <div className="space-picker-notice" data-tone="warning">
            <strong>还有未保存的修改</strong>
            <p>放弃这次输入后将切换到{target(confirmation)}。</p>
          </div>
          <div className="space-picker-actions">
            <button ref={keepEditing} className="primary" type="button" onClick={dismiss}>
              继续编辑
            </button>
            <button type="button" onClick={() => void execute(confirmation)}>
              放弃修改并切换
            </button>
          </div>
        </>
      ) : busy ? (
        <div className="space-picker-notice" role="status">
          <strong>正在打开 {target(busy)}</strong>
          <p>目标工作区可用后再切换。取消后留在原工作区。</p>
        </div>
      ) : (
        <>
          {failure && (
            <div className="space-picker-notice" data-tone="error" role="alert">
              <strong>
                {failure.action.kind === 'switch' ? '未能切换空间' : '未能新建工作区'}
              </strong>
              <p>
                {failure.status === 401
                  ? '访问令牌已失效，请重新进入工作台。'
                  : failure.status === 403 || failure.status === 404
                    ? '目标空间当前不可访问。'
                    : failure.quota
                      ? `${failure.quota}。`
                      : duplicateName
                        ? '此租户下已有同名工作区。请改名，或返回列表核对。'
                        : '仍在原工作区。请检查连接后重试。'}
              </p>
              {failure.action.kind === 'switch' && (
                <button type="button" onClick={() => choose(failure.action)}>
                  重试切换
                </button>
              )}
            </div>
          )}
          {creating ? (
            <form
              className="space-picker-create"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  canCreate &&
                  validName &&
                  !duplicateName &&
                  currentTenant &&
                  defaultTenantId !== undefined
                ) {
                  choose({
                    kind: 'create',
                    tenant: currentTenant,
                    defaultTenantId,
                    name: normalized,
                  });
                }
              }}
            >
              <label htmlFor={inputId}>工作区名称</label>
              <input
                ref={input}
                id={inputId}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (failure) setFailure(undefined);
                }}
                placeholder="例如华东报销"
                aria-describedby={`${inputId}-hint`}
                disabled={createdBeforeFailure}
                required
              />
              <p id={`${inputId}-hint`}>
                新工作区位于{currentTenant?.name}，仅你可见。名称为 1 至 48 个字符。
              </p>
              <div className="space-picker-actions">
                {!createdBeforeFailure && (
                  <button
                    className="primary"
                    type="submit"
                    disabled={!canCreate || !validName || duplicateName}
                  >
                    {failure && !duplicateName ? '重试创建' : '创建并切换'}
                  </button>
                )}
                <button type="button" onClick={returnToList}>
                  取消
                </button>
              </div>
            </form>
          ) : !visible ? (
            directoryFailed ? (
              <div className="space-picker-notice" data-tone="error" role="alert">
                <p>无法加载可用空间。请检查连接后重试。</p>
                <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                  重新加载空间
                </button>
              </div>
            ) : (
              <p role="status">正在加载可用空间…</p>
            )
          ) : (
            <>
              <p>选择有权访问的租户和个人工作区。</p>
              {visible.groups.length === 0 && <p role="status">暂无可访问的租户。</p>}
              <div className="space-picker-groups">
                {visible.groups.map(({ tenant, workspaces, failed }) => (
                  <section className="space-picker-group" key={tenant.id} aria-label={tenant.name}>
                    <div className="space-picker-group-heading">
                      <h3>{tenant.name}</h3>
                      {!tenant.canWrite && <span className="space-picker-badge">只读</span>}
                    </div>
                    {failed ? (
                      <div className="space-picker-notice" data-tone="error" role="alert">
                        <p>无法加载此租户的工作区。</p>
                        <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                          重新加载空间
                        </button>
                      </div>
                    ) : workspaces ? (
                      workspaces.length ? (
                        <ul>
                          {workspaces.map((entry) => (
                            <li key={entry.id}>
                              <strong>{entry.name}</strong>
                              {tenant.id === currentTenantId && entry.id === workspace?.id ? (
                                <span className="space-picker-badge" data-current>
                                  当前工作区
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  aria-label={`切换到 ${tenant.name} / ${entry.name}`}
                                  onClick={() =>
                                    choose({
                                      kind: 'switch',
                                      selection: {
                                        defaultTenantId: visible.defaultTenantId,
                                        tenantId: tenant.id,
                                        tenantName: tenant.name,
                                        workspace: entry,
                                      },
                                    })
                                  }
                                >
                                  切换
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>暂无可访问的工作区。</p>
                      )
                    ) : (
                      <p role="status">正在加载工作区…</p>
                    )}
                    {tenant.id === currentTenantId && canCreate && workspaces && (
                      <button
                        type="button"
                        className="space-picker-create-trigger"
                        onClick={() => {
                          setFailure(undefined);
                          setCreating(true);
                        }}
                      >
                        新建工作区
                      </button>
                    )}
                  </section>
                ))}
              </div>
              <p className="space-picker-context">
                同名工作区的数据彼此独立，切换不会停止已启动的运行。
              </p>
            </>
          )}
        </>
      )}
    </dialog>
  );
}
