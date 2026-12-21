export interface Stage12EnterpriseConnector {
  name: '华东审批中心';
  connectedAt: string;
}

export type Stage12EnterpriseDecision = 'APPROVED' | 'REJECTED';
export type Stage12EnterpriseScenario = 'normal' | 'fail_once' | 'always_fail';
export type Stage12EnterpriseDeliveryStatus =
  'pending' | 'retry_wait' | 'delivered' | 'dead_letter';
export type Stage12EnterpriseLocalStatus = 'pending' | 'approved' | 'rejected';

export interface Stage12EnterpriseAttempt {
  attempt: number;
  occurredAt: string;
  httpStatus: number;
  message: string;
}

export interface Stage12EnterpriseDelivery {
  deliveryId: string;
  round: number;
  requestId: string;
  status: Stage12EnterpriseDeliveryStatus;
  createdAt: string;
  attempts: Stage12EnterpriseAttempt[];
}

export interface Stage12EnterpriseAudit {
  requestId: string;
  occurredAt: string;
  message: string;
}

export interface Stage12EnterpriseReceipt {
  eventId: string;
  workspaceId: string;
  runId: string | null;
  ticketId: string;
  title: string;
  externalId: string;
  customerId: string;
  decision: Stage12EnterpriseDecision;
  scenario: Stage12EnterpriseScenario;
  traceId: string;
  createdAt: string;
  deliveries: Stage12EnterpriseDelivery[];
  localStatus: Stage12EnterpriseLocalStatus;
  audit: Stage12EnterpriseAudit[];
}

export interface Stage12EnterpriseOverview {
  connector: Stage12EnterpriseConnector | null;
  receipts: Stage12EnterpriseReceipt[];
  canWrite: boolean;
  canReplay: boolean;
}

export interface Stage12EnterpriseConnectRequest {
  workspaceId: string;
}

export interface Stage12EnterpriseConnectResponse {
  connector: Stage12EnterpriseConnector;
}

export interface Stage12EnterpriseCreateRequest {
  workspaceId: string;
  runId: string | null;
  decision: Stage12EnterpriseDecision;
  scenario: Stage12EnterpriseScenario;
}

export interface Stage12EnterpriseReplayRequest {
  workspaceId: string;
  deliveryId: string;
}

export interface Stage12EnterpriseResponse {
  receipt: Stage12EnterpriseReceipt;
}

export interface Stage12EnterpriseWebhookRequest {
  eventId: string;
  tenantId: string;
  subjectId: string;
  workspaceId: string;
  runId: string | null;
  ticketId: string;
  externalId: string;
  customerId: string;
  decision: Stage12EnterpriseDecision;
  scenario: Stage12EnterpriseScenario;
  traceId: string;
  deliveryId: string;
  round: number;
  attempt: number;
  nonce: string;
}

export interface Stage12EnterpriseWebhookResponse {
  duplicate: boolean;
}
