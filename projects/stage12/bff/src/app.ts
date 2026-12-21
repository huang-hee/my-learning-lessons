import type { Stage12EventEnvelope, Stage12RequestContext } from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { AgentError, MAX_EVENT_BATCH_SIZE, type AgentClient } from './agent.ts';
import { routeProjects } from './agent-project-routes.ts';
import { routeDesktopNotes } from './desktop-routes.ts';
import { enterpriseWebhookPath } from './enterprise-protocol.ts';
import { receiveEnterpriseWebhook, routeEnterprise } from './enterprise-routes.ts';
import type { EnterpriseApi } from './enterprise.ts';
import { BffError, invalid, notFound, sendError, sendJson } from './errors.ts';
import {
  createInternalVerifier,
  readEdgeContext,
  readSingleHeader,
  requireScope,
} from './identity.ts';
import { decodeStoredPlan, encodePlan, KNOWLEDGE_MARKER, MAX_RUN_INPUT } from './knowledge-plan.ts';
import { knowledgeSelection, routeKnowledge } from './knowledge-routes.ts';
import { knowledgeUnavailable, type KnowledgeApi } from './knowledge.ts';
import { createRealtimeBridge, RealtimeError } from './realtime.ts';
import {
  hasFields,
  idValue,
  isId,
  queryId,
  readBody,
  readIdempotencyKey,
  stringValue,
} from './request.ts';
import {
  parseAgentSnapshot,
  Store,
  terminal,
  type Run,
  type RunRecord,
  type SessionRecord,
} from './store.ts';
import { TASK_MARKER } from './task-protocol.ts';
import { routeTasks } from './task-routes.ts';
import type { RunnerApi } from './task-runner.ts';
import { createTasks } from './tasks.ts';

const RUN_PATH =
  /^\/v1\/runs\/([A-Za-z0-9_-]+)(?:(\/events|\/cancel)|\/approvals\/([A-Za-z0-9_-]+))?$/;

interface BffOptions {
  databasePath: string;
  internalToken: string;
  agent: AgentClient;
  knowledge?: KnowledgeApi;
  runner?: RunnerApi;
  enterprise?: EnterpriseApi;
  realtimeUrl: string;
  apiKey: string;
  allowedOrigins: string[];
}

export function createBffApp(options: BffOptions) {
  const verifyInternal = createInternalVerifier(options.internalToken);
  const store = new Store(options.databasePath);
  const { agent, knowledge } = options;
  const tasks = createTasks(store.tasks, agent, options.runner);
  const creations = new Map<string, Promise<void>>();
  const realtime = createRealtimeBridge({
    realtimeUrl: options.realtimeUrl,
    apiKey: options.apiKey,
    allowedOrigins: options.allowedOrigins,
    verifyInternal,
    resolveTopic(context, topic) {
      if (!context.scopes.includes('runs:read')) return null;
      const [kind, id, extra] = topic.split(':');
      if (!id || extra !== undefined) return null;
      if (kind === 'run') return store.findRun(context, id) ? topic : null;
      if (kind !== 'session') return null;
      const session = store.findSession(context, id);
      if (!session) return null;
      return session.upstreamSessionId === null
        ? 'unmapped'
        : `session:${session.upstreamSessionId}`;
    },
    resolveSessionRun(context, sessionId, runId) {
      if (!context.scopes.includes('runs:read')) return null;
      const run = store.findRun(context, runId);
      if (!run || run.sessionId !== sessionId) return null;
      return run.knowledgeNote ? { question: decodeStoredPlan(run.input).question } : {};
    },
  });

  const server = createServer((request, response) => {
    void handle(request, response);
  });
  server.on('upgrade', (request, socket, head) => realtime.handleUpgrade(request, socket, head));
  let stopping: Promise<void> | undefined;
  function stopTasks(): Promise<void> {
    stopping ??= tasks.close();
    return stopping;
  }
  server.on('listening', () => tasks.start());
  server.on('close', () => {
    realtime.close();
    void stopTasks().then(() => store.close());
  });

  function ownedSession(context: Stage12RequestContext, id: string): SessionRecord {
    const session = store.findSession(context, id);
    if (!session) throw notFound();
    return session;
  }

  async function refresh(run: RunRecord): Promise<RunRecord> {
    return terminal(run.status) ? run : store.updateRun(run, await agent.getRun(run.id));
  }

  // 上游创建要等待网络。按会话排队，其他会话可以独立执行。
  async function createRun(
    context: Stage12RequestContext,
    sessionId: string,
    submission:
      | { input: string; projectId?: string }
      | { knowledgeKey: string; resolveInput: () => Promise<string> },
    key: string,
  ): Promise<{ run: Run; status: 200 | 201 }> {
    const previous = creations.get(sessionId) ?? Promise.resolve();
    const operation = previous.then(async () => {
      // 先查原请求，重放时复用已落库的计划，即使知识服务暂时不可用。
      let reservation = store.checkRunReservation(context, sessionId, key, submission);
      if (!reservation) {
        const input = 'input' in submission ? submission.input : await submission.resolveInput();
        reservation = store.reserveRun(context, sessionId, key, submission, input);
      }
      if (reservation.runId !== null) {
        const existing = store.findRun(context, reservation.runId);
        if (!existing) throw new Error('幂等记录对应的运行不存在');
        return { run: existing, status: 200 as const, cached: true };
      }

      let created;
      try {
        created = await agent.createRun({
          input: reservation.input,
          idempotencyKey: key,
          context: { ...context, requestId: reservation.requestId },
          agentSnapshot: parseAgentSnapshot(reservation.agentSnapshot),
          ...(reservation.upstreamSessionId === null
            ? {}
            : { upstreamSessionId: reservation.upstreamSessionId }),
        });
      } catch (error) {
        // 请求超时后上游可能已创建运行。保留意向，使用同一个键重试。
        if (error instanceof AgentError && error.status < 500 && !error.retryable) {
          store.discardRunRequest(context, key);
        }
        throw error;
      }

      const run = store.recordRun(context, reservation, key, created);
      realtime.notifySessionMapped(sessionId, run.id);
      return { run, status: created.created ? (201 as const) : (200 as const), cached: false };
    });

    const finished = operation.then(
      () => undefined,
      () => undefined,
    );
    creations.set(sessionId, finished);
    const result = await operation.finally(() => {
      if (creations.get(sessionId) === finished) creations.delete(sessionId);
    });
    // 重放只读运行状态，释放创建队列后再查上游。
    const run = result.cached ? await refresh(result.run) : result.run;
    return { run: publicRun(run), status: result.status };
  }

  async function history(
    run: RunRecord,
    after: number,
    context: Stage12RequestContext,
  ): Promise<Stage12EventEnvelope[]> {
    const cached = store.listEvents(run.id, after, MAX_EVENT_BATCH_SIZE);
    // 客户端可以从任意位置补读，缓存里可能先出现后面的一页。
    const contiguous: Stage12EventEnvelope[] = [];
    let cursor = after;
    for (const event of cached) {
      if (event.seq !== cursor + 1) break;
      contiguous.push(event);
      cursor = event.seq;
    }
    if (
      contiguous.length === MAX_EVENT_BATCH_SIZE ||
      (terminal(run.status) && cursor >= run.lastSeq)
    ) {
      return contiguous;
    }

    const batch = await agent.readEvents(run.id, cursor, { ...context, requestId: run.requestId });
    store.recordEvents(run, batch);
    return [...contiguous, ...batch].slice(0, MAX_EVENT_BATCH_SIZE);
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let requestId: string = randomUUID();
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const method = request.method;
      const path = url.pathname;
      if (method === 'GET' && path === '/healthz') {
        sendJson(response, 200, { status: 'ok' });
        return;
      }

      if (!verifyInternal(request)) throw new BffError(401, 'unauthorized', '缺少有效的 Edge 凭据');
      if (method === 'POST' && path === enterpriseWebhookPath) {
        const edgeRequestId = readSingleHeader(request, 'x-request-id');
        if (readSingleHeader(request, 'x-enterprise-verified') !== '1' || !isId(edgeRequestId)) {
          throw new BffError(401, 'unauthorized', '缺少有效的 Edge 回执验证上下文');
        }
        requestId = edgeRequestId;
        await receiveEnterpriseWebhook(request, response, store, requestId);
        return;
      }

      const { context, encoded: edgeContext } = readEdgeContext(request);
      requestId = context.requestId;

      if (method === 'GET' && path === '/v1/workspaces') {
        requireScope(context, 'runs:read');
        sendJson(response, 200, { workspaces: store.listWorkspaces(context) });
        return;
      }

      if (method === 'POST' && path === '/v1/workspaces') {
        requireScope(context, 'runs:write');
        const body = await readBody(request);
        if (!hasFields(body, 'name')) throw invalid('body');
        if (typeof body.name !== 'string' || !body.name.isWellFormed()) throw invalid('name');
        const name = stringValue(body.name.trim(), 'name', 48);
        sendJson(response, 201, { workspace: store.createWorkspace(context, name) });
        return;
      }

      if (path === '/v1/agent-projects' || path.startsWith('/v1/agent-projects/')) {
        await routeProjects({ request, response, url, context, store });
        return;
      }

      if (method === 'GET' && path === '/v1/sessions') {
        requireScope(context, 'runs:read');
        const workspaceId = queryId(url, 'workspaceId');
        if (!store.ownsWorkspace(context, workspaceId)) throw notFound();
        sendJson(response, 200, { sessions: store.listSessions(workspaceId) });
        return;
      }

      if (method === 'POST' && path === '/v1/sessions') {
        requireScope(context, 'runs:write');
        const body = await readBody(request);
        const workspaceId = idValue(body.workspaceId, 'workspaceId');
        if (!store.ownsWorkspace(context, workspaceId)) throw notFound();
        const title = stringValue(body.title, 'title', 200).trim();
        const key =
          request.headersDistinct['idempotency-key'] !== undefined ||
          context.idempotencyKey !== undefined
            ? readIdempotencyKey(request, context)
            : undefined;
        const { session, created } = store.createSession(workspaceId, title, key);
        sendJson(response, created ? 201 : 200, { session });
        return;
      }

      if (path === '/v1/tasks' || path.startsWith('/v1/tasks/')) {
        await routeTasks({
          tasks,
          url,
          request,
          response,
          context,
          ownsWorkspace: (workspaceId) => store.ownsWorkspace(context, workspaceId),
        });
        return;
      }

      if (path === '/v1/enterprise' || path.startsWith('/v1/enterprise/')) {
        await routeEnterprise({
          request,
          response,
          url,
          context,
          edgeContext,
          store,
          enterprise: options.enterprise,
        });
        return;
      }

      if (path === '/v1/desktop/notes') {
        await routeDesktopNotes(request, response, url, context, store.desktop);
        return;
      }

      if (path.startsWith('/v1/knowledge/')) {
        await routeKnowledge({
          url,
          request,
          response,
          context,
          edgeContext,
          knowledge,
          ownsWorkspace: (workspaceId) => store.ownsWorkspace(context, workspaceId),
        });
        return;
      }

      if (method === 'GET' && path === '/v1/runs') {
        requireScope(context, 'runs:read');
        const session = ownedSession(context, queryId(url, 'sessionId'));
        const runs: Run[] = [];
        for (const run of store.listRuns(session.id)) runs.push(publicRun(await refresh(run)));
        sendJson(response, 200, { runs });
        return;
      }

      if (method === 'POST' && path === '/v1/runs') {
        requireScope(context, 'runs:write');
        const key = readIdempotencyKey(request, context);
        const body = await readBody(request);
        const isKnowledgeRun = Object.hasOwn(body, 'knowledge');
        if (isKnowledgeRun) requireScope(context, 'runs:read');
        const session = ownedSession(context, idValue(body.sessionId, 'sessionId'));
        let result;
        if (isKnowledgeRun) {
          if (!hasFields(body, 'sessionId', 'knowledge')) throw invalid('body');
          const { answerId, title } = knowledgeSelection(body.knowledge);
          result = await createRun(
            context,
            session.id,
            {
              knowledgeKey: JSON.stringify([answerId, title]),
              async resolveInput() {
                if (!knowledge) throw knowledgeUnavailable();
                const plan = await knowledge.plan(
                  { workspaceId: session.workspaceId, edgeContext },
                  answerId,
                  title,
                );
                return encodePlan(plan);
              },
            },
            key,
          );
        } else {
          const withProject = Object.hasOwn(body, 'projectId');
          if (
            withProject
              ? !hasFields(body, 'sessionId', 'input', 'projectId')
              : !hasFields(body, 'sessionId', 'input')
          ) {
            throw invalid('body');
          }
          const input = stringValue(body.input, 'input', MAX_RUN_INPUT);
          if (input.includes(KNOWLEDGE_MARKER) || input.includes(TASK_MARKER)) {
            throw invalid('input');
          }
          const projectId = withProject ? idValue(body.projectId, 'projectId') : undefined;
          result = await createRun(context, session.id, { input, projectId }, key);
        }
        sendJson(response, result.status, { run: result.run });
        return;
      }

      if (method === 'POST' && path === '/v1/tickets') {
        requireScope(context, 'runs:read');
        await readBody(request, true);
        const origin = readSingleHeader(request, 'origin');
        if (origin === undefined && request.headersDistinct.origin !== undefined) {
          throw invalid('Origin');
        }
        sendJson(response, 201, await realtime.issueTicket(context, origin));
        return;
      }

      const matched = RUN_PATH.exec(path);
      if (!matched?.[1]) throw notFound();
      const [, runId, suffix, callId] = matched;
      const readable = method === 'GET' && (suffix === '/events' || (!suffix && !callId));
      const cancelling = method === 'POST' && suffix === '/cancel';
      const deciding = method === 'POST' && callId !== undefined;
      if (!readable && !cancelling && !deciding) throw notFound();

      requireScope(context, readable ? 'runs:read' : cancelling ? 'runs:write' : 'approvals:write');
      const run = store.findRun(context, runId);
      if (!run) throw notFound();
      if (run.knowledgeNote && !readable) requireScope(context, 'runs:read');

      if (readable && suffix === '/events') {
        sendJson(response, 200, { events: await history(run, parseAfter(url), context) });
        return;
      }

      if (cancelling) {
        await readBody(request, true);
        const cancelled = store.updateRun(run, await agent.cancelRun(runId));
        sendJson(response, 200, { run: publicRun(cancelled) });
        return;
      }

      if (deciding) {
        const body = await readBody(request);
        if (run.knowledgeNote && !hasFields(body, 'decision')) throw invalid('body');
        const { decision } = body;
        if (decision !== 'approve' && decision !== 'reject') throw invalid('decision');
        const decided = store.updateRun(run, await agent.decideApproval(runId, callId, decision));
        sendJson(response, 200, { run: publicRun(decided) });
        return;
      }

      sendJson(response, 200, { run: publicRun(await refresh(run)) });
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      // 提前拒绝鉴权或路由时丢弃请求体，连接仍可被下一个请求复用。
      request.resume();
      if (error instanceof BffError) {
        sendError(response, requestId, error);
      } else if (error instanceof AgentError || error instanceof RealtimeError) {
        sendError(
          response,
          requestId,
          new BffError(
            error.status,
            error.code,
            error.message,
            error.retryable,
            error instanceof AgentError ? error.details : undefined,
          ),
        );
      } else {
        console.error('BFF 请求处理失败', { requestId, error });
        sendError(response, requestId, new BffError(500, 'internal_error', 'BFF 请求处理失败'));
      }
    }
  }

  return {
    server,
    close() {
      realtime.close();
      void stopTasks();
      return new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else void stopTasks().then(resolve, reject);
        });
      });
    },
  };
}

function publicRun(run: RunRecord): Run {
  const { id, sessionId, input, status, createdAt, lastSeq } = run;
  if (run.knowledgeNote) {
    const knowledgePlan = decodeStoredPlan(input);
    return {
      id,
      sessionId,
      input: knowledgePlan.question,
      status,
      createdAt,
      lastSeq,
      knowledgePlan,
    };
  }
  const agentSnapshot = parseAgentSnapshot(run.agentSnapshot);
  return {
    id,
    sessionId,
    input,
    status,
    createdAt,
    lastSeq,
    ...(agentSnapshot && { agentSnapshot }),
  };
}

function parseAfter(url: URL): number {
  const values = url.searchParams.getAll('after');
  if (values.length === 0) return 0;
  const number = Number(values[0]);
  if (values.length !== 1 || !/^\d+$/.test(values[0] ?? '') || !Number.isSafeInteger(number)) {
    throw invalid('after');
  }
  return number;
}
