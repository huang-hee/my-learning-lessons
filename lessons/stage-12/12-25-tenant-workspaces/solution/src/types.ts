// #region scope-types
export interface Identity {
  subjectId: string;
}

export interface Scope extends Identity {
  tenantId: string;
}

export interface Tenant {
  id: string;
  name: string;
}

export interface TenantAccess {
  tenants: (Tenant & { canWrite: boolean })[];
  defaultTenantId: string | null;
}

export interface Grant {
  subjectId: string;
  tenantId: string;
  canWrite: boolean;
}

export interface Workspace {
  id: string;
  name: string;
}

export interface WorkspaceRow extends Workspace {
  tenantId: string;
  subjectId: string;
}
// #endregion scope-types

export interface Run {
  id: string;
  workspaceId: string;
  title: string;
}

export interface State {
  tenants: Tenant[];
  grants: Grant[];
  workspaces: WorkspaceRow[];
  runs: Run[];
}

export class ServiceError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 501;

  constructor(status: ServiceError['status'], message: string) {
    super(message);
    this.status = status;
  }
}
