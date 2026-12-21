import type {
  Stage12ErrorCode,
  Stage12ErrorResponse,
  Stage12EventEnvelope,
  Stage12RunStatus,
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
}

export type ApprovalDecision = 'approve' | 'reject';

interface Ticket {
  ticket: string;
  expires_at: string;
}

export interface WorkbenchApi {
  listWorkspaces(signal?: AbortSignal): Promise<Workspace[]>;
  listSessions(workspaceId: string, signal?: AbortSignal): Promise<Session[]>;
  createSession(workspaceId: string, title: string, signal?: AbortSignal): Promise<Session>;
  listRuns(sessionId: string, signal?: AbortSignal): Promise<Run[]>;
  getRun(runId: string, signal?: AbortSignal): Promise<Run>;
  createRun(
    sessionId: string,
    input: string,
    idempotencyKey: string,
    signal?: AbortSignal,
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

export function createApi(token: string, fetcher: typeof fetch = fetch): WorkbenchApi {
  async function request<T>(
    path: string,
    signal?: AbortSignal,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token.trim()}`);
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
    body: Record<string, unknown>,
    signal?: AbortSignal,
    headers?: HeadersInit,
  ): Promise<T> {
    return request<T>(path, signal, { method: 'POST', body: JSON.stringify(body), headers });
  }

  return {
    async listWorkspaces(signal) {
      return (await request<{ workspaces: Workspace[] }>('/v1/workspaces', signal)).workspaces;
    },
    async listSessions(workspaceId, signal) {
      const query = new URLSearchParams({ workspaceId });
      return (await request<{ sessions: Session[] }>(`/v1/sessions?${query}`, signal)).sessions;
    },
    async createSession(workspaceId, title, signal) {
      return (await post<{ session: Session }>('/v1/sessions', { workspaceId, title }, signal))
        .session;
    },
    async listRuns(sessionId, signal) {
      const query = new URLSearchParams({ sessionId });
      return (await request<{ runs: Run[] }>(`/v1/runs?${query}`, signal)).runs;
    },
    async getRun(runId, signal) {
      return (await request<{ run: Run }>(runPath(runId), signal)).run;
    },
    async createRun(sessionId, input, idempotencyKey, signal) {
      const send = () =>
        post<{ run: Run }>('/v1/runs', { sessionId, input }, signal, {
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
  };
}
