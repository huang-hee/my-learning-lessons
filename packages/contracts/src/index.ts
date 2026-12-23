import type { Stage12AgentSnapshot } from './agent-project.ts';
import type { Stage12KnowledgePlan } from './knowledge.ts';

export { STAGE12_AGENT_TOOLS } from './agent-project.ts';
export type {
  Stage12AgentConfig,
  Stage12AgentProject,
  Stage12AgentProjectCreateRequest,
  Stage12AgentProjectDraftRequest,
  Stage12AgentProjectListResponse,
  Stage12AgentProjectPublishRequest,
  Stage12AgentProjectResponse,
  Stage12AgentProjectRollbackRequest,
  Stage12AgentProjectSummary,
  Stage12AgentRelease,
  Stage12AgentSnapshot,
  Stage12AgentTool,
  Stage12AgentVersion,
} from './agent-project.ts';
export type {
  Stage12DesktopAudit,
  Stage12DesktopNote,
  Stage12DesktopSaveRequest,
} from './desktop.ts';
export type {
  Stage12EnterpriseAttempt,
  Stage12EnterpriseAudit,
  Stage12EnterpriseConnector,
  Stage12EnterpriseConnectRequest,
  Stage12EnterpriseConnectResponse,
  Stage12EnterpriseCreateRequest,
  Stage12EnterpriseDecision,
  Stage12EnterpriseDelivery,
  Stage12EnterpriseDeliveryStatus,
  Stage12EnterpriseLocalStatus,
  Stage12EnterpriseOverview,
  Stage12EnterpriseReceipt,
  Stage12EnterpriseReplayRequest,
  Stage12EnterpriseResponse,
  Stage12EnterpriseScenario,
  Stage12EnterpriseWebhookRequest,
  Stage12EnterpriseWebhookResponse,
} from './enterprise.ts';
export type {
  Stage12CreateRunRequest,
  Stage12KnowledgeCitation,
  Stage12KnowledgeDocument,
  Stage12KnowledgeDocumentList,
  Stage12KnowledgeDocumentVersion,
  Stage12KnowledgeImportRequest,
  Stage12KnowledgePlan,
  Stage12KnowledgePlanRequest,
  Stage12KnowledgePlanSelection,
  Stage12KnowledgeRollbackRequest,
  Stage12KnowledgeSearchRequest,
  Stage12KnowledgeSearchResult,
  Stage12KnowledgeVersion,
} from './knowledge.ts';
export type {
  Stage12Task,
  Stage12TaskAttempt,
  Stage12TaskCreateRequest,
  Stage12TaskDecisionRequest,
  Stage12TaskEvent,
  Stage12TaskEventsResponse,
  Stage12TaskExecution,
  Stage12TaskJobStatus,
  Stage12TaskListResponse,
  Stage12TaskPlan,
  Stage12TaskResponse,
  Stage12TaskRetryRequest,
  Stage12TaskScenario,
  Stage12TaskStatus,
  Stage12TaskSummary,
} from './task.ts';
export type {
  Stage12Tenant,
  Stage12TenantListResponse,
  Stage12Workspace,
  Stage12WorkspaceCreateRequest,
  Stage12WorkspaceListResponse,
  Stage12WorkspaceResponse,
} from './workspace.ts';

export type Stage12RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface Stage12Run {
  id: string;
  sessionId: string;
  input: string;
  status: Stage12RunStatus;
  createdAt: string;
  lastSeq: number;
  knowledgePlan?: Stage12KnowledgePlan;
  agentSnapshot?: Stage12AgentSnapshot;
}

export type Stage12ErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'policy_denied'
  | 'idempotency_conflict'
  | 'upstream_unavailable'
  | 'timeout'
  | 'internal_error';

export interface Stage12RequestContext {
  requestId: string;
  tenantId: string;
  subjectId: string;
  scopes: string[];
  traceparent?: string;
  runId?: string;
  idempotencyKey?: string;
  /** 凭据的过期时间，Unix 秒，取自 JWT 的 exp。API Key 没有过期时间，不带这一项。 */
  credentialExpiresAt?: number;
}

export interface Stage12Error {
  code: Stage12ErrorCode;
  message: string;
  requestId: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface Stage12ErrorResponse {
  error: Stage12Error;
}

export interface Stage12EventEnvelope<TData = unknown> {
  version: 1;
  eventId: string;
  eventType: string;
  seq: number;
  occurredAt: string;
  requestId: string;
  runId: string;
  tenantId: string;
  data: TData;
}

/** 租户、主体和幂等键三者确定一条记录，不同主体可以使用同一个键。 */
export interface Stage12IdempotencyRequest {
  tenantId: string;
  subjectId: string;
  idempotencyKey: string;
  requestHash: string;
}

export interface Stage12IdempotencyResult<TResponse = unknown> {
  replayed: boolean;
  response: TResponse;
}
