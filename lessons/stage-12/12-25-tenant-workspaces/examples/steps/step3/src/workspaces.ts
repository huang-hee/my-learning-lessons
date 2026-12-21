// #region imports
import { randomUUID } from 'node:crypto';
import {
  ServiceError,
  type Identity,
  type Run,
  type Scope,
  type State,
  type TenantAccess,
  type Workspace,
  type WorkspaceRow,
} from './types.ts';
// #endregion imports

// #region tenant-access
function requireTenant(state: State, scope: Scope, write = false): void {
  const grant = state.grants.find(
    (item) => item.subjectId === scope.subjectId && item.tenantId === scope.tenantId,
  );
  if (!grant || (write && !grant.canWrite)) {
    throw new ServiceError(403, '当前账号在该租户没有所需权限');
  }
}

export function listTenants(state: State, identity: Identity): TenantAccess {
  const tenants = state.grants.flatMap((grant) => {
    if (grant.subjectId !== identity.subjectId) return [];
    const tenant = state.tenants.find((item) => item.id === grant.tenantId);
    return tenant ? [{ ...tenant, canWrite: grant.canWrite }] : [];
  });
  return { tenants, defaultTenantId: tenants[0]?.id ?? null };
}
// #endregion tenant-access

// #region list-workspaces
export function listWorkspaces(state: State, scope: Scope): Workspace[] {
  requireTenant(state, scope);
  return state.workspaces
    .filter((row) => row.tenantId === scope.tenantId && row.subjectId === scope.subjectId)
    .map(({ id, name }) => ({ id, name }));
}
// #endregion list-workspaces

// #region create-workspace
export function createWorkspace(state: State, scope: Scope, inputName: string): Workspace {
  requireTenant(state, scope, true);
  const name = inputName.trim();
  if (name.length === 0 || [...name].length > 48) {
    throw new ServiceError(400, '工作区名称须为 1～48 个字符');
  }
  if (listWorkspaces(state, scope).some((item) => item.name === name)) {
    throw new ServiceError(409, '该租户下已有同名个人工作区');
  }

  const id = randomUUID();
  state.workspaces.push({ id, name, tenantId: scope.tenantId, subjectId: scope.subjectId });
  return { id, name };
}
// #endregion create-workspace

// #region workspace-access
function requireWorkspace(
  state: State,
  scope: Scope,
  workspaceId: string,
  write = false,
): WorkspaceRow {
  requireTenant(state, scope, write);
  const workspace = state.workspaces.find(
    (row) =>
      row.id === workspaceId &&
      row.tenantId === scope.tenantId &&
      row.subjectId === scope.subjectId,
  );
  if (!workspace) throw new ServiceError(404, '工作区不存在');
  return workspace;
}

export function getWorkspace(state: State, scope: Scope, workspaceId: string): Workspace {
  const { id, name } = requireWorkspace(state, scope, workspaceId);
  return { id, name };
}
// #endregion workspace-access

// #region read-runs
export function listRuns(state: State, scope: Scope, workspaceId: string): Run[] {
  const workspace = requireWorkspace(state, scope, workspaceId);
  return state.runs.filter((run) => run.workspaceId === workspace.id).map((run) => ({ ...run }));
}

export function readRun(state: State, scope: Scope, workspaceId: string, runId: string): Run {
  const workspace = requireWorkspace(state, scope, workspaceId);
  const run = state.runs.find((item) => item.id === runId && item.workspaceId === workspace.id);
  if (!run) throw new ServiceError(404, '运行记录不存在');
  return { ...run };
}
// #endregion read-runs

// #region write-runs
export function createRun(state: State, scope: Scope, workspaceId: string, title: string): Run {
  const workspace = requireWorkspace(state, scope, workspaceId, true);
  const run = { id: randomUUID(), workspaceId: workspace.id, title };
  state.runs.push(run);
  return { ...run };
}
// #endregion write-runs
