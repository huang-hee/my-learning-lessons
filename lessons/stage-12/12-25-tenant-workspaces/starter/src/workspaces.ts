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
export function listTenants(state: State, identity: Identity): TenantAccess {
  void state;
  void identity;
  return { tenants: [], defaultTenantId: null };
}
// #endregion tenant-access

// #region list-workspaces
export function listWorkspaces(state: State, scope: Scope): Workspace[] {
  void state;
  void scope;
  return [];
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
