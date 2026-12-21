import { timingSafeEqual } from 'node:crypto';

type Context = { requestId: string; tenantId: string; subjectId: string; scopes: string[] };
type Workspace = { id: string; name: string; tenantId: string; subjectId: string };
type Session = { id: string; workspaceId: string; title: string; createdAt: string };
type Run = {
  id: string;
  sessionId: string;
  input: string;
  status: 'waiting_approval' | 'running' | 'cancelled';
  createdAt: string;
  lastSeq: number;
};
type Decision = 'approve' | 'reject';
type Agent = {
  startRun: (sessionId: string, input: string, context: Context) => Promise<Run>;
  decideApproval: (
    runId: string,
    callId: string,
    decision: Decision,
    context: Context,
  ) => Promise<Run | undefined>;
};
type Options = {
  edgeToken: string;
  workspaces: Workspace[];
  newSessionId: () => string;
  now: () => string;
  agent: Agent;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  return value.trim();
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function problem(status: 400 | 401 | 403 | 404 | 503, requestId = 'untrusted'): Response {
  const code = {
    400: 'invalid_request',
    401: 'unauthorized',
    403: 'forbidden',
    404: 'not_found',
    503: 'upstream_unavailable',
  }[status];
  return Response.json(
    { error: { code, message: code, requestId, retryable: status === 503 } },
    { status },
  );
}

function sameToken(value: string, expected: string): boolean {
  const candidate = Buffer.from(value);
  const configured = Buffer.from(expected);
  return (
    configured.length > 0 &&
    candidate.length === configured.length &&
    timingSafeEqual(candidate, configured)
  );
}

// #region read-context
function readContext(request: Request, edgeToken: string): Context | undefined {
  if (!sameToken(request.headers.get('x-edge-token') ?? '', edgeToken)) return;
  const encoded = request.headers.get('x-edge-context');
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return;

  try {
    const value: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!isRecord(value)) return;
    const { requestId, tenantId, subjectId, scopes } = value;
    if (
      typeof requestId !== 'string' ||
      !requestId.trim() ||
      typeof tenantId !== 'string' ||
      !tenantId.trim() ||
      typeof subjectId !== 'string' ||
      !subjectId.trim() ||
      !Array.isArray(scopes) ||
      !scopes.every((scope): scope is string => typeof scope === 'string')
    )
      return;
    return { requestId, tenantId, subjectId, scopes };
  } catch {
    return;
  }
}
// #endregion read-context

export function createHandler({ edgeToken, workspaces, newSessionId, now, agent }: Options) {
  const sessions = new Map<string, Session>();
  const runs = new Map<string, Run>();

  // #region workspaces
  function owns(workspace: Workspace, context: Context): boolean {
    return workspace.tenantId === context.tenantId && workspace.subjectId === context.subjectId;
  }

  function ownsWorkspace(workspaceId: string, context: Context): boolean {
    return workspaces.some((workspace) => workspace.id === workspaceId && owns(workspace, context));
  }

  function listWorkspaces(context: Context): Response {
    const visible = workspaces
      .filter((workspace) => owns(workspace, context))
      .map(({ id, name }) => ({ id, name }));
    return Response.json({ workspaces: visible });
  }
  // #endregion workspaces

  // #region sessions
  function listSessions(workspaceId: string | null, context: Context): Response {
    if (!workspaceId) return problem(400, context.requestId);
    if (!ownsWorkspace(workspaceId, context)) return problem(404, context.requestId);
    const visible = [...sessions.values()].filter((session) => session.workspaceId === workspaceId);
    return Response.json({ sessions: visible });
  }

  async function createSession(request: Request, context: Context): Promise<Response> {
    const body = await readBody(request);
    const workspaceId = text(body.workspaceId);
    const title = text(body.title);
    if (!workspaceId || !title) return problem(400, context.requestId);
    if (!ownsWorkspace(workspaceId, context)) return problem(404, context.requestId);

    const session = { id: newSessionId(), workspaceId, title, createdAt: now() };
    sessions.set(session.id, session);
    return Response.json({ session }, { status: 201 });
  }
  // #endregion sessions

  // #region runs
  function ownsSession(sessionId: string, context: Context): boolean {
    const session = sessions.get(sessionId);
    return session !== undefined && ownsWorkspace(session.workspaceId, context);
  }

  function listRuns(sessionId: string | null, context: Context): Response {
    if (!sessionId) return problem(400, context.requestId);
    if (!ownsSession(sessionId, context)) return problem(404, context.requestId);
    const visible = [...runs.values()].filter((run) => run.sessionId === sessionId);
    return Response.json({ runs: visible });
  }

  async function createRun(request: Request, context: Context): Promise<Response> {
    const body = await readBody(request);
    const sessionId = text(body.sessionId);
    const input = text(body.input);
    if (!sessionId || !input) return problem(400, context.requestId);
    if (!ownsSession(sessionId, context)) return problem(404, context.requestId);

    const run = await agent.startRun(sessionId, input, context);
    runs.set(run.id, run);
    return Response.json({ run }, { status: 201 });
  }
  // #endregion runs

  // #region approvals
  async function decideApproval(
    request: Request,
    context: Context,
    runId: string,
    callId: string,
  ): Promise<Response> {
    const run = runs.get(runId);
    if (!run || !ownsSession(run.sessionId, context)) return problem(404, context.requestId);

    const { decision } = await readBody(request);
    if (decision !== 'approve' && decision !== 'reject') return problem(400, context.requestId);

    const updated = await agent.decideApproval(runId, callId, decision, context);
    if (!updated) return problem(404, context.requestId);
    runs.set(runId, updated);
    return Response.json({ run: updated });
  }
  // #endregion approvals

  function withScope(context: Context, scope: string, handle: () => Response | Promise<Response>) {
    return context.scopes.includes(scope) ? handle() : problem(403, context.requestId);
  }

  return async (request: Request): Promise<Response> => {
    const context = readContext(request, edgeToken);
    if (!context) return problem(401);

    const { pathname, searchParams } = new URL(request.url);
    const method = request.method;
    if (method === 'GET' && pathname === '/v1/workspaces') {
      return withScope(context, 'runs:read', () => listWorkspaces(context));
    }
    if (pathname === '/v1/sessions') {
      if (method === 'GET') {
        return withScope(context, 'runs:read', () =>
          listSessions(searchParams.get('workspaceId'), context),
        );
      }
      if (method === 'POST') {
        return withScope(context, 'runs:write', () => createSession(request, context));
      }
    }
    // #region route-dispatch
    try {
      if (pathname === '/v1/runs') {
        if (method === 'GET') {
          return withScope(context, 'runs:read', () =>
            listRuns(searchParams.get('sessionId'), context),
          );
        }
        if (method === 'POST') {
          return await withScope(context, 'runs:write', () => createRun(request, context));
        }
      }
      const approval = /^\/v1\/runs\/([^/]+)\/approvals\/([^/]+)$/.exec(pathname);
      const runId = approval?.[1];
      const callId = approval?.[2];
      if (method === 'POST' && runId && callId) {
        return await withScope(context, 'approvals:write', () =>
          decideApproval(request, context, runId, callId),
        );
      }
    } catch {
      return problem(503, context.requestId);
    }
    return problem(404, context.requestId);
    // #endregion route-dispatch
  };
}
