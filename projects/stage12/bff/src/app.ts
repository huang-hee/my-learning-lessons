import type { Stage12EventEnvelope, Stage12RequestContext } from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { AgentError, MAX_EVENT_BATCH_SIZE, type AgentClient } from './agent.ts';
import { BffError, invalid, notFound, sendError, sendJson } from './errors.ts';
import { createInternalVerifier, readContext, readSingleHeader, requireScope } from './identity.ts';
import { createRealtimeBridge, RealtimeError } from './realtime.ts';
import { Store, terminal, type Run, type RunRecord, type SessionRecord } from './store.ts';

const MAX_BODY_BYTES = 64 * 1024;
const RUN_PATH =
  /^\/v1\/runs\/([A-Za-z0-9_-]+)(?:(\/events|\/cancel)|\/approvals\/([A-Za-z0-9_-]+))?$/;

interface BffOptions {
  databasePath: string;
  internalToken: string;
  agent: AgentClient;
  realtimeUrl: string;
  apiKey: string;
  allowedOrigins: string[];
}

export function createBffApp(options: BffOptions) {
  const verifyInternal = createInternalVerifier(options.internalToken);
  const store = new Store(options.databasePath);
  const { agent } = options;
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
  });

  const server = createServer((request, response) => {
    void handle(request, response);
  });
  server.on('upgrade', (request, socket, head) => realtime.handleUpgrade(request, socket, head));
  server.on('close', () => {
    realtime.close();
    store.close();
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
    input: string,
    key: string,
  ): Promise<{ run: Run; status: 200 | 201 }> {
    const previous = creations.get(sessionId) ?? Promise.resolve();
    const operation = previous.then(async () => {
      const reservation = store.reserveRun(context, sessionId, key, input);
      if (reservation.runId !== null) {
        const existing = store.findRun(context, reservation.runId);
        if (!existing) throw new Error('幂等记录对应的运行不存在');
        return { run: existing, status: 200 as const, cached: true };
      }

      let created;
      try {
        created = await agent.createRun({
          input,
          idempotencyKey: key,
          context: { ...context, requestId: reservation.requestId },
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
      const context = readContext(request);
      requestId = context.requestId;

      if (method === 'GET' && path === '/v1/workspaces') {
        requireScope(context, 'runs:read');
        sendJson(response, 200, { workspaces: [store.workspace(context)] });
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
        sendJson(response, 201, { session: store.createSession(workspaceId, title) });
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
        const key = readSingleHeader(request, 'idempotency-key');
        if (key === undefined || !/^[\x20-\x7e]{1,255}$/.test(key) || key.trim() === '') {
          throw invalid('Idempotency-Key');
        }
        if (context.idempotencyKey !== undefined && context.idempotencyKey !== key) {
          throw invalid('Idempotency-Key');
        }
        const body = await readBody(request);
        const session = ownedSession(context, idValue(body.sessionId, 'sessionId'));
        const input = stringValue(body.input, 'input', 8000);
        const result = await createRun(context, session.id, input, key);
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
        const { decision } = await readBody(request);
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
      return new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    },
  };
}

function publicRun(run: RunRecord): Run {
  const { id, sessionId, input, status, createdAt, lastSeq } = run;
  return { id, sessionId, input, status, createdAt, lastSeq };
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

function queryId(url: URL, name: string): string {
  const values = url.searchParams.getAll(name);
  if (values.length !== 1) throw invalid(name);
  return idValue(values[0], name);
}

function idValue(value: unknown, name: string): string {
  const id = stringValue(value, name, 128);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw invalid(name);
  return id;
}

function stringValue(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim() === '' || Array.from(value).length > maxLength) {
    throw invalid(name);
  }
  return value;
}

async function readBody(
  request: IncomingMessage,
  allowEmpty = false,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  // 超限后先退出迭代，保留连接用于发送 413。
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    const chunk = part as Buffer;
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BffError(413, 'invalid_request', '请求体超过大小限制');
    chunks.push(chunk);
  }
  if (size === 0 && allowEmpty) return {};
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw invalid('body');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid('body');
  return value as Record<string, unknown>;
}
