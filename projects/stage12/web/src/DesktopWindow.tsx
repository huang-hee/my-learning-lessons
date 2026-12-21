import { useEffect, useMemo, useState } from 'react';
import { Header } from './App';
import { desktopApi } from './desktopBridge';
import { SpaceSwitcher } from './SpaceSwitcher';
import type { WorkspaceSelection } from './SpaceSwitcher';
import { SyncDraft } from './SyncDraft';

const defaultApi = desktopApi();

function tenantSelector(tenantId: string, defaultTenantId: string) {
  return tenantId === defaultTenantId ? undefined : tenantId;
}

export function DesktopWindow() {
  const [scope, setScope] = useState<WorkspaceSelection>();
  const [hasUnsaved, setHasUnsaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [unavailable, setUnavailable] = useState<'no-tenants' | 'failed'>();
  const tenant = scope && tenantSelector(scope.tenantId, scope.defaultTenantId);
  const api = useMemo(() => desktopApi(tenant), [tenant]);

  // 先确认已授权的空间，再用工作区与回执编号读取 SQLite 记录。
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const { tenants, defaultTenantId } = await defaultApi.listTenants(signal);
      signal.throwIfAborted();
      const tenant = tenants.find(({ id }) => id === defaultTenantId) ?? tenants[0];
      if (!tenant) {
        setUnavailable('no-tenants');
        return;
      }
      const workspaceApi = desktopApi(tenantSelector(tenant.id, defaultTenantId));
      const [workspace] = await workspaceApi.listWorkspaces(signal);
      if (!workspace) throw new Error('无法找到此租户的工作区。');
      signal.throwIfAborted();
      setScope({ tenantId: tenant.id, tenantName: tenant.name, defaultTenantId, workspace });
    })().catch(() => {
      if (!signal.aborted) setUnavailable('failed');
    });
    return () => controller.abort();
  }, [attempt]);

  async function switchSpace(next: WorkspaceSelection, signal: AbortSignal) {
    const nextApi = desktopApi(tenantSelector(next.tenantId, next.defaultTenantId));
    const workspaces = await nextApi.listWorkspaces(signal);
    const workspace = workspaces.find(({ id }) => id === next.workspace.id);
    if (!workspace) throw new Error('目标工作区不可用。');
    signal.throwIfAborted();
    setHasUnsaved(false);
    setUnavailable(undefined);
    setScope({ ...next, workspace });
  }

  return (
    <div className="shell task-shell desktop-shell">
      <Header
        spaceControl={
          <SpaceSwitcher
            createApiForTenant={desktopApi}
            tenantId={scope?.tenantId}
            tenantName={scope?.tenantName}
            workspace={scope?.workspace}
            onSwitch={switchSpace}
            hasUnsaved={hasUnsaved}
            disabled={!scope && !unavailable}
          />
        }
      />
      <main className="view sync-center">
        {scope && (
          <p className="workbench-location muted">
            {scope.tenantName} / {scope.workspace.name}
          </p>
        )}
        <h1>离线草稿</h1>
        {scope ? (
          <SyncDraft
            key={JSON.stringify([scope.tenantId, scope.workspace.id])}
            api={api}
            native
            workspaceId={scope.workspace.id}
            onUnsavedChange={setHasUnsaved}
          />
        ) : unavailable ? (
          <section className="panel" role="alert">
            <h2>{unavailable === 'no-tenants' ? '没有可访问的租户' : '暂时无法打开工作区'}</h2>
            <p>
              {unavailable === 'no-tenants'
                ? '当前凭据没有任何租户的读取权限。'
                : '请确认本机工作台仍在运行。恢复连接后可重新载入这个工作区的草稿。'}
            </p>
            <button
              className="primary"
              type="button"
              onClick={() => {
                setUnavailable(undefined);
                setAttempt((value) => value + 1);
              }}
            >
              重新连接
            </button>
          </section>
        ) : (
          <p role="status">正在确认工作区…</p>
        )}
      </main>
    </div>
  );
}
