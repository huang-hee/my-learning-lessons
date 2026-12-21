export interface Stage12DesktopSaveRequest {
  workspaceId: string;
  eventId: string;
  deviceId: string;
  baseVersion: number;
  text: string;
}

export interface Stage12DesktopAudit {
  version: number;
  deviceId: string;
  requestId: string;
  occurredAt: string;
}

export interface Stage12DesktopNote {
  workspaceId: string;
  eventId: string;
  version: number;
  text: string;
  canWrite: boolean;
  audit: Stage12DesktopAudit[];
}
