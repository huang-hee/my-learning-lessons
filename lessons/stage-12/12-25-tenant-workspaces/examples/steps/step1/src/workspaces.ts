// #region imports
import {
  ServiceError,
  type Identity,
  type Run,
  type Scope,
  type State,
  type TenantAccess,
  type Workspace,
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
  void state;
  void scope;
  void inputName;
  throw new ServiceError(501, '练习中尚未实现创建工作区');
}
// #endregion create-workspace

// #region workspace-access
export function getWorkspace(state: State, scope: Scope, workspaceId: string): Workspace {
  void state;
  void scope;
  void workspaceId;
  throw new ServiceError(501, '练习中尚未实现读取工作区');
}
// #endregion workspace-access

// #region read-runs
export function listRuns(state: State, scope: Scope, workspaceId: string): Run[] {
  void state;
  void scope;
  void workspaceId;
  return [];
}

export function readRun(state: State, scope: Scope, workspaceId: string, runId: string): Run {
  void state;
  void scope;
  void workspaceId;
  void runId;
  throw new ServiceError(501, '练习中尚未实现读取运行记录');
}
// #endregion read-runs

// #region write-runs
export function createRun(state: State, scope: Scope, workspaceId: string, title: string): Run {
  void state;
  void scope;
  void workspaceId;
  void title;
  throw new ServiceError(501, '练习中尚未实现创建运行记录');
}
// #endregion write-runs
