export interface Stage12Tenant {
  id: string;
  name: string;
  canWrite: boolean;
}

export interface Stage12TenantListResponse {
  tenants: Stage12Tenant[];
  defaultTenantId: string;
}

export interface Stage12Workspace {
  id: string;
  name: string;
}

export interface Stage12WorkspaceListResponse {
  workspaces: Stage12Workspace[];
}

export interface Stage12WorkspaceCreateRequest {
  name: string;
}

export interface Stage12WorkspaceResponse {
  workspace: Stage12Workspace;
}
