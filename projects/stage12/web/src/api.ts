import type {
  Stage12AgentConfig,
  Stage12AgentProject,
  Stage12AgentProjectSummary,
  Stage12AgentSnapshot,
  Stage12DesktopNote,
  Stage12DesktopSaveRequest,
  Stage12EnterpriseConnectResponse,
  Stage12EnterpriseConnector,
  Stage12EnterpriseCreateRequest,
  Stage12EnterpriseOverview,
  Stage12EnterpriseReceipt,
  Stage12EnterpriseReplayRequest,
  Stage12EnterpriseResponse,
  Stage12ErrorCode,
  Stage12ErrorResponse,
  Stage12EventEnvelope,
  Stage12KnowledgeCitation as Citation,
  Stage12KnowledgeDocument as KnowledgeDocument,
  Stage12KnowledgeDocumentList,
  Stage12KnowledgeDocumentVersion as SourceDocument,
  Stage12KnowledgePlan as KnowledgePlan,
  Stage12KnowledgePlanSelection as KnowledgePlanRequest,
  Stage12KnowledgeSearchResult as KnowledgeAnswer,
  Stage12KnowledgeVersion as KnowledgeVersion,
  Stage12RunStatus,
  Stage12Task,
  Stage12TaskCreateRequest,
  Stage12TaskDecisionRequest,
  Stage12TaskEvent,
  Stage12TaskEventsResponse,
  Stage12TaskListResponse,
  Stage12TaskResponse,
  Stage12Tenant,
} from '@mll/contracts';

export interface Workspace {
  id: string;
  name: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  title: string;
  createdAt: string;
}

export interface Run {
  id: string;
  sessionId: string;
  input: string;
  status: Stage12RunStatus;
  createdAt: string;
  lastSeq: number;
  knowledgePlan?: KnowledgePlan;
  agentSnapshot?: Stage12AgentSnapshot;
}

export type {
  Citation,
  KnowledgeAnswer,
  KnowledgeDocument,
  KnowledgePlan,
  KnowledgePlanRequest,
  KnowledgeVersion,
  SourceDocument,
};

export type ApprovalDecision = 'approve' | 'reject';

interface Ticket {
  ticket: string;
  expires_at: string;
}

export interface WorkbenchApi {
  listWorkspaces(signal?: AbortSignal): Promise<Workspace[]>;
  listSessions(workspaceId: string, signal?: AbortSignal): Promise<Session[]>;
  createSession(
    workspaceId: string,
    title: string,
    signal?: AbortSignal,
    idempotencyKey?: string,
  ): Promise<Session>;
  listRuns(sessionId: string, signal?: AbortSignal): Promise<Run[]>;
  getRun(runId: string, signal?: AbortSignal): Promise<Run>;
  createRun(
    sessionId: string,
    input: string | KnowledgePlanRequest,
    idempotencyKey: string,
    signal?: AbortSignal,
    projectId?: string,
  ): Promise<Run>;
  cancelRun(runId: string, signal?: AbortSignal): Promise<Run>;
  decideApproval(
    runId: string,
    callId: string,
    decision: ApprovalDecision,
    signal?: AbortSignal,
  ): Promise<Run>;
  listEvents(runId: string, after: number, signal?: AbortSignal): Promise<Stage12EventEnvelope[]>;
  createTicket(signal?: AbortSignal): Promise<Ticket>;
}

export interface G7Api {
  listTenants(signal?: AbortSignal): Promise<{ tenants: Stage12Tenant[]; defaultTenantId: string }>;
  createWorkspace(name: string, signal?: AbortSignal): Promise<Workspace>;
  listProjects(
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<{ projects: Stage12AgentProjectSummary[]; canWrite: boolean }>;
  /** 列表只含生效版本，全部版本和发布记录按项目读取。 */
  getProject(
    workspaceId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<Stage12AgentProject>;
  createProject(
    workspaceId: string,
    name: string,
    config: Stage12AgentConfig,
    signal?: AbortSignal,
  ): Promise<Stage12AgentProject>;
  saveDraft(
    projectId: string,
    revision: number,
    config: Stage12AgentConfig,
    signal?: AbortSignal,
  ): Promise<Stage12AgentProject>;
  publishProject(
    projectId: string,
    revision: number,
    signal?: AbortSignal,
  ): Promise<Stage12AgentProject>;
  rollbackProject(
    projectId: string,
    revision: number,
    version: number,
    signal?: AbortSignal,
  ): Promise<Stage12AgentProject>;
}

interface KnowledgeApi {
  listDocuments(workspaceId: string, signal?: AbortSignal): Promise<Stage12KnowledgeDocumentList>;
  importDocument(
    workspaceId: string,
    title: string,
    text: string,
    signal?: AbortSignal,
  ): Promise<KnowledgeDocument>;
  readDocument(
    workspaceId: string,
    sourceId: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<SourceDocument>;
  rollbackDocument(
    workspaceId: string,
    sourceId: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<KnowledgeDocument>;
  searchKnowledge(
    workspaceId: string,
    question: string,
    signal?: AbortSignal,
  ): Promise<KnowledgeAnswer>;
  createKnowledgePlan(
    workspaceId: string,
    knowledge: KnowledgePlanRequest,
    signal?: AbortSignal,
  ): Promise<KnowledgePlan>;
}

export interface TaskApi {
  listTasks(workspaceId: string, signal?: AbortSignal): Promise<Stage12TaskListResponse>;
  getTask(runId: string, signal?: AbortSignal): Promise<Stage12Task>;
  createTask(
    body: Stage12TaskCreateRequest,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<Stage12Task>;
  decideTask(
    runId: string,
    decision: Stage12TaskDecisionRequest['decision'],
    signal?: AbortSignal,
  ): Promise<Stage12Task>;
  cancelTask(runId: string, signal?: AbortSignal): Promise<Stage12Task>;
  retryTask(
    runId: string,
    executionId: string,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<Stage12Task>;
  listTaskEvents(runId: string, after: number, signal?: AbortSignal): Promise<Stage12TaskEvent[]>;
}

export interface EnterpriseApi {
  getEnterprise(workspaceId: string, signal?: AbortSignal): Promise<Stage12EnterpriseOverview>;
  connectEnterprise(
    workspaceId: string,
    key: string,
    signal?: AbortSignal,
  ): Promise<Stage12EnterpriseConnector>;
  createEnterpriseReceipt(
    body: Stage12EnterpriseCreateRequest,
    key: string,
    signal?: AbortSignal,
  ): Promise<Stage12EnterpriseReceipt>;
  replayEnterpriseReceipt(
    eventId: string,
    body: Stage12EnterpriseReplayRequest,
    key: string,
    signal?: AbortSignal,
  ): Promise<Stage12EnterpriseReceipt>;
}

export interface SyncApi extends Pick<EnterpriseApi, 'getEnterprise'> {
  getDesktopNote(
    workspaceId: string,
    eventId: string,
    signal?: AbortSignal,
  ): Promise<Stage12DesktopNote>;
  saveDesktopNote(
    body: Stage12DesktopSaveRequest,
    key: string,
    signal?: AbortSignal,
  ): Promise<Stage12DesktopNote>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: Stage12ErrorCode;
  readonly retryable: boolean;
  readonly requestId?: string;
  readonly details?: Record<string, unknown>;
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    error: Omit<Stage12ErrorResponse['error'], 'requestId'> & {
      requestId?: string;
    },
    retryAfterSeconds?: number,
  ) {
    super(error.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code;
    this.retryable = error.retryable;
    this.requestId = error.requestId;
    this.details = error.details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function readError(response: Response, body: Stage12ErrorResponse | null): ApiError {
  const error = body?.error;
  const retryAfter = response.headers.get('Retry-After');
  const seconds = retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) : NaN;
  const retryAfterSeconds = Number.isSafeInteger(seconds) ? seconds : undefined;
  if (
    typeof error?.message === 'string' &&
    typeof error.code === 'string' &&
    typeof error.retryable === 'boolean'
  ) {
    return new ApiError(response.status, error, retryAfterSeconds);
  }
  return new ApiError(
    response.status,
    {
      code: response.status >= 500 ? 'upstream_unavailable' : 'invalid_request',
      message: `请求失败（HTTP ${response.status}）`,
      retryable: response.status >= 500 || response.status === 429,
    },
    retryAfterSeconds,
  );
}

function runPath(runId: string): string {
  return `/v1/runs/${encodeURIComponent(runId)}`;
}

const knowledgePath = '/v1/knowledge';
const tasksPath = '/v1/tasks';
const enterprisePath = '/v1/enterprise';
const notesPath = '/v1/desktop/notes';

function taskPath(runId: string): string {
  return `${tasksPath}/${encodeURIComponent(runId)}`;
}

function documentPath(sourceId: string): string {
  return `${knowledgePath}/documents/${encodeURIComponent(sourceId)}`;
}

export function createApi(
  token: string,
  fetcher: typeof fetch = fetch,
  tenantId?: string,
): WorkbenchApi & KnowledgeApi & TaskApi & EnterpriseApi & SyncApi & G7Api {
  async function request<T>(
    path: string,
    signal?: AbortSignal,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (token.trim()) headers.set('Authorization', `Bearer ${token.trim()}`);
    if (tenantId) headers.set('X-Stage12-Tenant', tenantId);
    headers.set('Accept', 'application/json');
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');

    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        headers,
        signal,
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new ApiError(0, {
        code: 'upstream_unavailable',
        message: '连接工作台失败，请重试',
        retryable: true,
      });
    }

    const body: unknown = await response.json().catch(() => null);
    signal?.throwIfAborted();
    if (!response.ok) throw readError(response, body as Stage12ErrorResponse | null);
    if (body === null || typeof body !== 'object') {
      throw new ApiError(response.status, {
        code: 'upstream_unavailable',
        message: '工作台返回了无效的响应',
        retryable: true,
      });
    }
    return body as T;
  }

  function post<T>(
    path: string,
    body: object,
    signal?: AbortSignal,
    headers?: HeadersInit,
  ): Promise<T> {
    return request<T>(path, signal, { method: 'POST', body: JSON.stringify(body), headers });
  }

  return {
    listTenants: (signal) => request('/v1/tenants', signal),
    async listWorkspaces(signal) {
      return (await request<{ workspaces: Workspace[] }>('/v1/workspaces', signal)).workspaces;
    },
    async createWorkspace(name, signal) {
      return (await post<{ workspace: Workspace }>('/v1/workspaces', { name }, signal)).workspace;
    },
    listProjects(workspaceId, signal) {
      const query = new URLSearchParams({ workspaceId });
      return request(`/v1/agent-projects?${query}`, signal);
    },
    async getProject(workspaceId, projectId, signal) {
      const query = new URLSearchParams({ workspaceId, projectId });
      return (
        await request<{ project: Stage12AgentProject }>(`/v1/agent-projects?${query}`, signal)
      ).project;
    },
    async createProject(workspaceId, name, { instructions, tools }, signal) {
      return (
        await post<{ project: Stage12AgentProject }>(
          '/v1/agent-projects',
          { workspaceId, name, instructions, tools },
          signal,
        )
      ).project;
    },
    async saveDraft(projectId, revision, { instructions, tools }, signal) {
      return (
        await post<{ project: Stage12AgentProject }>(
          `/v1/agent-projects/${encodeURIComponent(projectId)}/draft`,
          { revision, instructions, tools },
          signal,
        )
      ).project;
    },
    async publishProject(projectId, revision, signal) {
      return (
        await post<{ project: Stage12AgentProject }>(
          `/v1/agent-projects/${encodeURIComponent(projectId)}/publish`,
          { revision },
          signal,
        )
      ).project;
    },
    async rollbackProject(projectId, revision, version, signal) {
      return (
        await post<{ project: Stage12AgentProject }>(
          `/v1/agent-projects/${encodeURIComponent(projectId)}/rollback`,
          { revision, version },
          signal,
        )
      ).project;
    },
    async listSessions(workspaceId, signal) {
      const query = new URLSearchParams({ workspaceId });
      return (await request<{ sessions: Session[] }>(`/v1/sessions?${query}`, signal)).sessions;
    },
    async createSession(workspaceId, title, signal, idempotencyKey) {
      const headers =
        idempotencyKey === undefined ? undefined : { 'Idempotency-Key': idempotencyKey };
      return (
        await post<{ session: Session }>('/v1/sessions', { workspaceId, title }, signal, headers)
      ).session;
    },
    async listRuns(sessionId, signal) {
      const query = new URLSearchParams({ sessionId });
      return (await request<{ runs: Run[] }>(`/v1/runs?${query}`, signal)).runs;
    },
    async getRun(runId, signal) {
      return (await request<{ run: Run }>(runPath(runId), signal)).run;
    },
    async createRun(sessionId, input, idempotencyKey, signal, projectId) {
      const body =
        typeof input === 'string'
          ? { sessionId, input, ...(projectId && { projectId }) }
          : { sessionId, knowledge: input };
      const send = () =>
        post<{ run: Run }>('/v1/runs', body, signal, {
          'Idempotency-Key': idempotencyKey,
        });
      try {
        return (await send()).run;
      } catch (error) {
        // 请求可能已经落库。用同一个键和请求体取回结果。
        if (!(error instanceof ApiError) || error.status !== 0) throw error;
        signal?.throwIfAborted();
        return (await send()).run;
      }
    },
    async cancelRun(runId, signal) {
      return (await post<{ run: Run }>(`${runPath(runId)}/cancel`, {}, signal)).run;
    },
    async decideApproval(runId, callId, decision, signal) {
      const path = `${runPath(runId)}/approvals/${encodeURIComponent(callId)}`;
      return (await post<{ run: Run }>(path, { decision }, signal)).run;
    },
    async listEvents(runId, after, signal) {
      const query = new URLSearchParams({ after: String(after) });
      return (
        await request<{ events: Stage12EventEnvelope[] }>(
          `${runPath(runId)}/events?${query}`,
          signal,
        )
      ).events;
    },
    createTicket: (signal) => post<Ticket>('/v1/tickets', {}, signal),
    listDocuments(workspaceId, signal) {
      const query = new URLSearchParams({ workspaceId });
      return request(`${knowledgePath}/documents?${query}`, signal);
    },
    async importDocument(workspaceId, title, text, signal) {
      const { document } = await post<{ document: KnowledgeDocument }>(
        `${knowledgePath}/documents`,
        { workspaceId, title, text },
        signal,
      );
      return document;
    },
    readDocument(workspaceId, sourceId, version, signal) {
      const query = new URLSearchParams({ workspaceId, version: String(version) });
      return request(`${documentPath(sourceId)}?${query}`, signal);
    },
    async rollbackDocument(workspaceId, sourceId, version, signal) {
      const { document } = await post<{ document: KnowledgeDocument }>(
        `${documentPath(sourceId)}/rollback`,
        { workspaceId, version },
        signal,
      );
      return document;
    },
    searchKnowledge(workspaceId, question, signal) {
      return post(`${knowledgePath}/search`, { workspaceId, question }, signal);
    },
    async createKnowledgePlan(workspaceId, knowledge, signal) {
      const { plan } = await post<{ plan: KnowledgePlan }>(
        `${knowledgePath}/plans`,
        { workspaceId, ...knowledge },
        signal,
      );
      return plan;
    },
    listTasks(workspaceId, signal) {
      const query = new URLSearchParams({ workspaceId });
      return request(`${tasksPath}?${query}`, signal);
    },
    async getTask(runId, signal) {
      return (await request<Stage12TaskResponse>(taskPath(runId), signal)).task;
    },
    async createTask(body, idempotencyKey, signal) {
      return (
        await post<Stage12TaskResponse>(tasksPath, body, signal, {
          'Idempotency-Key': idempotencyKey,
        })
      ).task;
    },
    async decideTask(runId, decision, signal) {
      return (await post<Stage12TaskResponse>(`${taskPath(runId)}/decision`, { decision }, signal))
        .task;
    },
    async cancelTask(runId, signal) {
      return (await post<Stage12TaskResponse>(`${taskPath(runId)}/cancel`, {}, signal)).task;
    },
    async retryTask(runId, executionId, idempotencyKey, signal) {
      return (
        await post<Stage12TaskResponse>(`${taskPath(runId)}/retry`, { executionId }, signal, {
          'Idempotency-Key': idempotencyKey,
        })
      ).task;
    },
    async listTaskEvents(runId, after, signal) {
      const query = new URLSearchParams({ after: String(after) });
      return (
        await request<Stage12TaskEventsResponse>(`${taskPath(runId)}/events?${query}`, signal)
      ).events;
    },
    getEnterprise(workspaceId, signal) {
      const query = new URLSearchParams({ workspaceId });
      return request(`${enterprisePath}?${query}`, signal);
    },
    getDesktopNote(workspaceId, eventId, signal) {
      const query = new URLSearchParams({ workspaceId, eventId });
      return request(`${notesPath}?${query}`, signal);
    },
    saveDesktopNote(body, key, signal) {
      return post(notesPath, body, signal, { 'Idempotency-Key': key });
    },
    async connectEnterprise(workspaceId, key, signal) {
      return (
        await post<Stage12EnterpriseConnectResponse>(
          `${enterprisePath}/connect`,
          { workspaceId },
          signal,
          { 'Idempotency-Key': key },
        )
      ).connector;
    },
    async createEnterpriseReceipt(body, key, signal) {
      return (
        await post<Stage12EnterpriseResponse>(`${enterprisePath}/receipts`, body, signal, {
          'Idempotency-Key': key,
        })
      ).receipt;
    },
    async replayEnterpriseReceipt(eventId, body, key, signal) {
      return (
        await post<Stage12EnterpriseResponse>(
          `${enterprisePath}/receipts/${encodeURIComponent(eventId)}/replay`,
          body,
          signal,
          { 'Idempotency-Key': key },
        )
      ).receipt;
    },
  };
}
