import type {
  Stage12AgentProject,
  Stage12EventEnvelope,
  Stage12KnowledgePlan,
  Stage12RequestContext,
  Stage12WorkspaceResponse,
} from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import { createApp as createCore } from '../../../agent-core/node/src/app.ts';
import { loadConfig as loadCoreConfig } from '../../../agent-core/node/src/config.ts';
import { createHttpServer } from '../../../agent-core/node/src/http/server.ts';
import { loadConfig as loadRealtimeConfig } from '../../../realtime-gateway/node/src/config.ts';
import { createGateway } from '../../../realtime-gateway/node/src/gateway.ts';
import { createLogger } from '../../../realtime-gateway/node/src/logger.ts';
import {
  AgentError,
  createAgentClient,
  MAX_EVENT_BATCH_SIZE,
  type AgentClient,
  type AgentRun,
} from '../src/agent.ts';
import { createBffApp } from '../src/app.ts';
import { BffError, notFound } from '../src/errors.ts';
import { KNOWLEDGE_MARKER } from '../src/knowledge-plan.ts';
import type { KnowledgeApi } from '../src/knowledge.ts';
import {
  MAX_SESSION_RUNS,
  MAX_WORKSPACE_SESSIONS,
  MAX_WORKSPACES,
  type Run,
  type Session,
} from '../src/store.ts';

const identity: Stage12RequestContext = {
  requestId: 'request-1',
  tenantId: 'tenant-1',
  subjectId: 'subject-1',
  scopes: ['runs:read', 'runs:write', 'approvals:write'],
};
const cleanup: Array<() => Promise<void>> = [];
const authToken = 'unit-test-internal-credential';

afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

function fixtures() {
  let next = 0;
  const runs = new Map<string, AgentRun>();
  function getRun(id: string): AgentRun {
    const run = runs.get(id);
    if (!run) throw new Error('运行不存在于上游测试替身');
    return run;
  }

  const agent = {
    createRun: vi.fn<AgentClient['createRun']>(({ upstreamSessionId }) => {
      const id = ++next;
      const run = {
        id: `run-${id}`,
        upstreamSessionId: upstreamSessionId ?? `session-${id}`,
        status: 'queued' as const,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastSeq: 0,
        created: true,
      };
      runs.set(run.id, run);
      return Promise.resolve(run);
    }),
    getRun: vi.fn<AgentClient['getRun']>((id) => Promise.resolve(getRun(id))),
    cancelRun: vi.fn<AgentClient['cancelRun']>((id) => {
      const run = { ...getRun(id), status: 'cancelled' as const, lastSeq: 2 };
      runs.set(id, run);
      return Promise.resolve(run);
    }),
    decideApproval: vi.fn<AgentClient['decideApproval']>((id) => {
      const run = { ...getRun(id), status: 'running' as const, lastSeq: 2 };
      runs.set(run.id, run);
      return Promise.resolve(run);
    }),
    readEvents: vi.fn<AgentClient['readEvents']>(() => Promise.resolve([])),
  };
  return { agent };
}

async function start(
  client: AgentClient,
  path = ':memory:',
  knowledge?: KnowledgeApi,
  runRecoveryMs?: number,
) {
  const app = createBffApp({
    runRecoveryMs,
    databasePath: path,
    internalToken: authToken,
    agent: client,
    knowledge,
    realtimeUrl: 'http://127.0.0.1:1',
    apiKey: 'unit-test-upstream-key',
    allowedOrigins: ['http://localhost:5178'],
  });
  const { server } = app;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务未绑定端口');
  let stopped = false;
  const close = async () => {
    if (stopped) return;
    stopped = true;
    await app.close();
  };
  cleanup.push(close);
  const base = `http://127.0.0.1:${address.port}`;
  return {
    base,
    close,
    request(
      url: string,
      options: {
        context?: Stage12RequestContext;
        method?: string;
        body?: unknown;
        key?: string;
        headers?: Record<string, string>;
      } = {},
    ) {
      const context = options.context ?? identity;
      return fetch(`${base}${url}`, {
        method: options.method,
        headers: {
          'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
          'x-edge-token': authToken,
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    },
  };
}

type Bff = Awaited<ReturnType<typeof start>>;

async function workspace(bff: Bff, context = identity): Promise<string> {
  const response = await bff.request('/v1/workspaces', { context });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { workspaces: Array<{ id: string; name: string }> };
  expect(body.workspaces).toHaveLength(1);
  expect(body.workspaces[0]?.name).toBe('运营中心');
  expect(body.workspaces[0]?.id).toBeTypeOf('string');
  return body.workspaces[0]!.id;
}

async function session(bff: Bff, context = identity): Promise<Session> {
  const workspaceId = await workspace(bff, context);
  const response = await bff.request('/v1/sessions', {
    context,
    method: 'POST',
    body: { workspaceId, title: '运营会话' },
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { session: Session }).session;
}

function requestRun(bff: Bff, sessionId: string, input: string, key: string, context = identity) {
  return bff.request('/v1/runs', { context, method: 'POST', body: { sessionId, input }, key });
}

async function bodyRun(response: Response): Promise<Run> {
  return ((await response.json()) as { run: Run }).run;
}

async function databasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'stage12-bff-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'bff.db');
}

function restoreLegacyWorkspaceSchema(path: string): void {
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  try {
    database.exec(`
      CREATE TABLE legacy_workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        UNIQUE (tenant_id, subject_id)
      );
      INSERT INTO legacy_workspaces SELECT * FROM workspaces;
      DROP TABLE workspaces;
      ALTER TABLE legacy_workspaces RENAME TO workspaces;
      ALTER TABLE runs DROP COLUMN agentSnapshot;
      ALTER TABLE run_requests DROP COLUMN agentSnapshot;
      PRAGMA user_version = 0;
    `);
  } finally {
    database.close();
  }
}

async function projectRequest(
  bff: Bff,
  path: string,
  body: unknown,
  expectedStatus = 200,
): Promise<Stage12AgentProject> {
  const response = await bff.request(`/v1/agent-projects${path}`, { method: 'POST', body });
  expect(response.status).toBe(expectedStatus);
  return ((await response.json()) as { project: Stage12AgentProject }).project;
}

async function listeningUrl(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('Stage 12 BFF 工作区与运行快照', () => {
  it('并发创建的同名工作区按租户和主体隔离，默认工作区排在首位', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const send = (name: string, context = identity) =>
      bff.request('/v1/workspaces', { method: 'POST', body: { name }, context });
    const responses = await Promise.all([send(' 差旅复核 '), send('差旅复核')]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    const created = (await responses
      .find(({ status }) => status === 201)!
      .json()) as Stage12WorkspaceResponse;
    expect(created).toMatchObject({ workspace: { name: '差旅复核' } });
    expect((await send('运营中心')).status).toBe(409);
    expect((await send(' ')).status).toBe(400);
    expect((await send('旅'.repeat(49))).status).toBe(400);
    expect((await send('华东报销', { ...identity, scopes: ['runs:read'] })).status).toBe(403);

    const list = await bff.request('/v1/workspaces');
    expect(await list.json()).toMatchObject({
      workspaces: [{ name: '运营中心' }, created.workspace],
    });
    for (const context of [
      { ...identity, tenantId: 'tenant-2' },
      { ...identity, subjectId: 'subject-2' },
    ]) {
      const response = await send('差旅复核', context);
      expect(response.status).toBe(201);
      const { workspace: isolated } = (await response.json()) as Stage12WorkspaceResponse;
      expect(isolated.id).not.toBe(created.workspace.id);
      expect(
        (await bff.request(`/v1/sessions?workspaceId=${created.workspace.id}`, { context })).status,
      ).toBe(404);
    }
  });

  it.each([
    ['换行', '差旅\n复核'],
    ['制表符', '差旅\t复核'],
    ['删除符', '差旅\u007f复核'],
    ['C1 控制字符', '差旅\u0085复核'],
    ['行分隔符', '差旅\u2028复核'],
    ['从右向左覆盖', '差旅\u202e复核'],
    ['方向隔离', '差旅\u2066复核'],
    ['阿拉伯文字方向标记', '差旅\u061c复核'],
    ['零宽空格', '差旅\u200b复核'],
    ['软连字符', '差旅\u00ad复核'],
  ])('工作区名含有%s时返回 400，不新建工作区', async (_, name) => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const response = await bff.request('/v1/workspaces', { method: 'POST', body: { name } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_request' } });
    const list = (await (await bff.request('/v1/workspaces')).json()) as {
      workspaces: unknown[];
    };
    expect(list.workspaces).toHaveLength(1);
  });

  it('工作区名首尾的换行照常去掉，空格、重音字母和表情可以使用', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    for (const [name, saved] of [
      ['\n差旅 复核\r\n', '差旅 复核'],
      ['Café 报销 🧾', 'Café 报销 🧾'],
    ]) {
      const response = await bff.request('/v1/workspaces', { method: 'POST', body: { name } });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ workspace: { name: saved } });
    }
  });

  it('迁移保留原工作区、会话、运行、待确认请求和桌面备注引用', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    const existing = await bodyRun(await requestRun(bff, own.id, '旧运行', 'old-run'));
    agent.createRun.mockRejectedValueOnce(new AgentError(504, 'timeout', '超时', true));
    expect((await requestRun(bff, own.id, '待确认运行', 'pending')).status).toBe(504);
    await bff.close();

    const database = new DatabaseSync(path);
    try {
      database
        .prepare('INSERT INTO enterprise_events VALUES (?, ?, ?, ?)')
        .run('legacy-event', own.workspaceId, 'legacy-identity', 'approved');
      database
        .prepare('INSERT INTO desktop_note_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(
          own.workspaceId,
          'legacy-event',
          1,
          '原有离线备注',
          'device',
          'request',
          '2030-01-01T00:00:00Z',
          'note',
        );
    } finally {
      database.close();
    }
    restoreLegacyWorkspaceSchema(path);

    const resumed = await start(agent, path);
    expect(await workspace(resumed)).toBe(own.workspaceId);
    const second = await resumed.request('/v1/workspaces', {
      method: 'POST',
      body: { name: '华东报销' },
    });
    expect(second.status).toBe(201);
    const response = await resumed.request(`/v1/runs?sessionId=${own.id}`);
    expect(await response.json()).toEqual({ runs: [existing] });
    expect((await requestRun(resumed, own.id, '旧运行', 'old-run')).status).toBe(200);
    expect((await requestRun(resumed, own.id, '待确认运行', 'other')).status).toBe(409);
    const retry = await requestRun(resumed, own.id, '待确认运行', 'pending');
    expect(retry.status).toBe(200);
    expect(await bodyRun(retry)).not.toHaveProperty('agentSnapshot');
    const note = await resumed.request(
      `/v1/desktop/notes?workspaceId=${own.workspaceId}&eventId=legacy-event`,
    );
    expect(await note.json()).toMatchObject({ version: 1, text: '原有离线备注' });
  });

  it('外键损坏时迁移回撤，修复旧数据后可以再迁移', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    await bff.close();
    restoreLegacyWorkspaceSchema(path);

    const database = new DatabaseSync(path, { enableForeignKeyConstraints: false });
    try {
      database.prepare('UPDATE sessions SET workspaceId = ?').run('missing-workspace');
      await expect(start(agent, path)).rejects.toThrow('工作区迁移后的外键检查失败');
      expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 0 });
      expect(database.prepare('SELECT id FROM workspaces').get()).toMatchObject({
        id: own.workspaceId,
      });
      expect(database.prepare('PRAGMA table_info(runs)').all()).not.toContainEqual(
        expect.objectContaining({ name: 'agentSnapshot' }),
      );
      database.prepare('UPDATE sessions SET workspaceId = ?').run(own.workspaceId);
    } finally {
      database.close();
    }

    const resumed = await start(agent, path);
    const response = await resumed.request(`/v1/sessions?workspaceId=${own.workspaceId}`);
    expect(await response.json()).toEqual({ sessions: [own] });
  });

  it('仅接受本工作区发布项目，网络重试和回放使用受理时快照', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    const first = await projectRequest(
      bff,
      '',
      {
        workspaceId: own.workspaceId,
        name: '差旅核对助手',
        instructions: '计算差旅费用',
        tools: ['calculator'],
      },
      201,
    );
    const createRun = (app: Bff, fields: Record<string, unknown>, key: string) =>
      app.request('/v1/runs', {
        method: 'POST',
        body: { sessionId: own.id, input: '核对住宿费', ...fields },
        key,
      });
    expect((await createRun(bff, { projectId: first.id }, 'same')).status).toBe(409);
    const v1 = await projectRequest(bff, `/${first.id}/publish`, { revision: first.revision });
    const otherWorkspace = await bff.request('/v1/workspaces', {
      method: 'POST',
      body: { name: '差旅复核' },
    });
    const { workspace: other } = (await otherWorkspace.json()) as Stage12WorkspaceResponse;
    const otherProject = await projectRequest(
      bff,
      '',
      {
        workspaceId: other.id,
        name: '外区项目',
        instructions: '外区指令',
        tools: [],
      },
      201,
    );
    expect((await createRun(bff, { projectId: otherProject.id }, 'same')).status).toBe(404);
    expect((await createRun(bff, { projectId: first.id, agentSnapshot: {} }, 'same')).status).toBe(
      400,
    );
    expect(
      (
        await createRun(
          bff,
          { projectId: first.id, knowledge: { answerId: 'answer', title: '标题' } },
          'same',
        )
      ).status,
    ).toBe(400);
    expect(agent.createRun).not.toHaveBeenCalled();

    const snapshot = {
      projectId: first.id,
      projectName: first.name,
      version: 1,
      ...first.draft,
    };
    agent.createRun.mockRejectedValueOnce(new AgentError(504, 'timeout', '超时', true));
    expect((await createRun(bff, { projectId: first.id }, 'same')).status).toBe(504);
    expect(agent.createRun.mock.lastCall?.[0].agentSnapshot).toEqual(snapshot);
    const draft = await projectRequest(bff, `/${first.id}/draft`, {
      revision: v1.revision,
      instructions: '计算并保存核对结果',
      tools: ['calculator', 'save_note'],
    });
    await projectRequest(bff, `/${first.id}/publish`, { revision: draft.revision });
    await bff.close();

    const resumed = await start(agent, path);
    expect((await createRun(resumed, {}, 'same')).status).toBe(409);
    expect((await createRun(resumed, { projectId: otherProject.id }, 'same')).status).toBe(409);
    expect((await createRun(resumed, { projectId: first.id }, 'another')).status).toBe(409);
    const replay = await createRun(resumed, { projectId: first.id }, 'same');
    expect(replay.status).toBe(200);
    const oldRun = await bodyRun(replay);
    expect(oldRun.agentSnapshot).toEqual(snapshot);
    expect(agent.createRun.mock.lastCall?.[0].agentSnapshot).toEqual(snapshot);
    const confirmed = await createRun(resumed, { projectId: first.id }, 'same');
    expect(confirmed.status).toBe(200);
    expect(await bodyRun(confirmed)).toEqual(oldRun);
    const next = await createRun(resumed, { projectId: first.id }, 'next');
    expect(next.status).toBe(201);
    expect((await bodyRun(next)).agentSnapshot).toMatchObject({ version: 2, ...draft.draft });
    const detail = await resumed.request(`/v1/runs/${oldRun.id}`);
    expect(await bodyRun(detail)).toEqual(oldRun);
    const listing = await resumed.request(`/v1/runs?sessionId=${own.id}`);
    expect(await listing.json()).toMatchObject({
      runs: [{ agentSnapshot: snapshot }, { agentSnapshot: { version: 2 } }],
    });
  });

  it('经真实 Realtime 将版本快照传到 Core 和模型请求', async () => {
    const mock = await startMockLlm();
    cleanup.push(() => mock.close());
    const apiKey = randomUUID();
    const core = createCore(
      loadCoreConfig({ API_KEYS: apiKey, DB_PATH: ':memory:', LLM_BASE_URL: mock.baseUrl }),
    );
    const coreServer = createHttpServer(core);
    const agentUrl = await listeningUrl(coreServer);
    cleanup.push(async () => {
      coreServer.closeAllConnections();
      await new Promise<void>((resolve) => coreServer.close(() => resolve()));
      core.db.close();
    });
    const logger = createLogger();
    logger.level = 'silent';
    const gateway = createGateway(
      loadRealtimeConfig({ API_KEYS: apiKey, UPSTREAM_URL: agentUrl }),
      logger,
    );
    const realtimeUrl = await listeningUrl(gateway.server);
    cleanup.push(() => gateway.close());
    const bff = await start(createAgentClient({ agentUrl, realtimeUrl, apiKey }));
    const own = await session(bff);
    const project = await projectRequest(
      bff,
      '',
      {
        workspaceId: own.workspaceId,
        name: '差旅核对助手',
        instructions: '核对差旅金额并给出明细',
        tools: ['calculator'],
      },
      201,
    );
    await projectRequest(bff, `/${project.id}/publish`, { revision: project.revision });

    const response = await bff.request('/v1/runs', {
      method: 'POST',
      body: { sessionId: own.id, input: '[[scenario:tool-auto]]', projectId: project.id },
      key: 'run-1',
    });
    expect(response.status).toBe(201);
    const run = await bodyRun(response);
    expect(run.agentSnapshot).toMatchObject({ version: 1, ...project.draft });
    await vi.waitFor(async () => {
      const result = await bff.request(`/v1/runs/${run.id}`);
      expect((await bodyRun(result)).status).toBe('completed');
    });
    const requests = await fetch(`${mock.url}/_mock/requests`);
    const { requests: recorded } = (await requests.json()) as { requests: unknown[] };
    expect(recorded[0]).toMatchObject({
      messages: [{ role: 'system', content: project.draft.instructions }, { role: 'user' }],
      tools: [{ function: { name: 'calculator' } }],
    });
    const history = await bff.request(`/v1/runs/${run.id}/events`);
    const { events } = (await history.json()) as { events: Stage12EventEnvelope[] };
    const completedTool = events.find(({ eventType }) => eventType === 'tool.completed');
    expect(completedTool?.data).toMatchObject({ result: { value: 3 } });
  });
});

describe('Stage 12 BFF HTTP 入口', () => {
  it.each([
    ['1 个字符', 'a', 200],
    ['127 个字符', 'a'.repeat(127), 200],
    ['128 个字符', 'a'.repeat(128), 200],
    ['128 个表情', '🧳'.repeat(128), 200],
    ['带组合字符的 128 个码点', 'e\u0301'.repeat(64), 200],
    ['中间有空格', '张三 (运营)', 200],
    ['空字符串', '', 401],
    ['129 个字符', 'a'.repeat(129), 401],
    ['129 个表情', '🧳'.repeat(129), 401],
    ['带组合字符的 130 个码点', 'e\u0301'.repeat(65), 401],
    ['一个空格', ' ', 401],
    ['全是空白', '\u3000\t\n', 401],
    ['开头有空格', ' user', 401],
    ['结尾有空格', 'user ', 401],
    ['结尾有换行', 'user\n', 401],
    ['开头有不换行空格', '\u00a0user', 401],
    ['中间有换行', 'us\ner', 401],
    ['C1 控制字符', 'us\u0085er', 401],
    ['软连字符', 'us\u00ader', 401],
    ['阿拉伯文字方向标记', 'us\u061cer', 401],
    ['零宽空格', 'us\u200ber', 401],
    ['行分隔符', 'us\u2028er', 401],
    ['从右向左覆盖', 'us\u202eer', 401],
    ['方向隔离', 'us\u2066er', 401],
    ['字节顺序标记', '\ufeffuser', 401],
    ['落单的代理项', 'us\ud800er', 401],
  ])('主体编号是%s时返回约定的状态码', async (_, subjectId, status) => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const response = await bff.request('/v1/workspaces', { context: { ...identity, subjectId } });
    expect(response.status).toBe(status);
    if (status === 401) {
      expect(await response.json()).toMatchObject({ error: { code: 'unauthorized' } });
    }
  });

  it.each([
    ['1 个字符', 'a', 200],
    ['带斜杠', 'legacy/default', 200],
    ['127 个字符', 'a'.repeat(127), 200],
    ['128 个字符', 'a'.repeat(128), 200],
    ['空字符串', '', 401],
    ['129 个字符', 'a'.repeat(129), 401],
    ['一个空格', ' ', 401],
    ['中间有空格', 'legacy default', 401],
    ['结尾有空格', 'acme ', 401],
    ['逗号', 'acme,beta', 401],
    ['中文', '租户', 401],
    ['全角字母', 'ａcme', 401],
    ['组合字符', 'e\u0301', 401],
    ['制表符', 'ac\tme', 401],
    ['结尾有换行', 'acme\n', 401],
    ['删除符', 'ac\u007fme', 401],
    ['零宽空格', 'ac\u200bme', 401],
  ])('租户编号是%s时返回约定的状态码', async (_, tenantId, status) => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const response = await bff.request('/v1/workspaces', { context: { ...identity, tenantId } });
    expect(response.status).toBe(status);
    if (status === 401) {
      expect(await response.json()).toMatchObject({ error: { code: 'unauthorized' } });
    }
  });

  it('先检查 Edge 凭据和 scope，再定位资源', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const missingToken = await bff.request('/v1/workspaces', {
      headers: { 'x-edge-token': '' },
    });
    expect(missingToken.status).toBe(401);
    expect(await missingToken.json()).toMatchObject({
      error: { code: 'unauthorized', retryable: false },
    });
    const malformedContext = await bff.request('/v1/workspaces', {
      headers: { 'x-edge-context': '!!!' },
    });
    expect(malformedContext.status).toBe(401);

    const readOnly = { ...identity, scopes: ['runs:read'] };
    const denied = await requestRun(bff, own.id, '汇总', 'read-only', readOnly);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: 'forbidden', requestId: identity.requestId },
    });
    const missingKey = await bff.request('/v1/runs', {
      method: 'POST',
      body: { sessionId: own.id, input: '汇总' },
    });
    expect(missingKey.status).toBe(400);
    expect(agent.createRun).not.toHaveBeenCalled();
  });

  it('创建运行的幂等键支持带空格的可见 ASCII，长度为 1 至 255', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);

    for (const key of ['', '   ', 'a\tb', 'café', 'x'.repeat(256)]) {
      const rejected = await requestRun(bff, own.id, '汇总', key);
      expect(rejected.status, JSON.stringify(key)).toBe(400);
      expect(await rejected.json()).toMatchObject({
        error: { code: 'invalid_request', details: { field: 'Idempotency-Key' } },
      });
    }
    expect(agent.createRun).not.toHaveBeenCalled();

    for (const key of ['x', `! ${'x'.repeat(252)}~`]) {
      const created = await requestRun(bff, own.id, '汇总', key, {
        ...identity,
        idempotencyKey: key,
      });
      expect(created.status).toBe(201);
      expect(agent.createRun.mock.lastCall?.[0].idempotencyKey).toBe(key);
    }
  });

  it('创建会话在重启后用原键读回，同名新提交和无键调用仍可新建', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const first = await start(agent, path);
    const workspaceId = await workspace(first);
    const title = '运营会话';
    const key = 'session-submit';
    const submit = (bff: Bff, requestKey?: string, requestTitle = title) =>
      bff.request('/v1/sessions', {
        method: 'POST',
        body: { workspaceId, title: requestTitle },
        key: requestKey,
      });

    const response = await submit(first, key);
    expect(response.status).toBe(201);
    const original = (await response.json()) as { session: Session };
    await first.close();

    const resumed = await start(agent, path);
    const retried = await submit(resumed, key, `  ${title}  `);
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual(original);

    const conflict = await submit(resumed, key, '另一份会话');
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ error: { code: 'idempotency_conflict' } });
    expect((await submit(resumed, '')).status).toBe(400);

    const sameTitle = await Promise.all([submit(resumed, 'fresh'), submit(resumed, 'fresh')]);
    expect(sameTitle.map(({ status }) => status).sort()).toEqual([200, 201]);
    expect((await submit(resumed)).status).toBe(201);
    expect((await submit(resumed)).status).toBe(201);

    const list = await resumed.request(`/v1/sessions?workspaceId=${workspaceId}`);
    const { sessions } = (await list.json()) as { sessions: Session[] };
    expect(sessions.map((item) => item.title)).toEqual(Array<string>(4).fill(title));
  });

  it('按租户与主体验证工作区、会话、运行和写操作的归属', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const created = await bodyRun(await requestRun(bff, own.id, '任务一', 'shared-key'));

    for (const context of [
      { ...identity, tenantId: 'tenant-2' },
      { ...identity, subjectId: 'subject-2' },
    ]) {
      const other = await session(bff, context);
      expect(other.workspaceId).not.toBe(own.workspaceId);
      for (const url of [
        `/v1/sessions?workspaceId=${own.workspaceId}`,
        `/v1/runs?sessionId=${own.id}`,
        `/v1/runs/${created.id}`,
        `/v1/runs/${created.id}/events`,
      ]) {
        expect((await bff.request(url, { context })).status).toBe(404);
      }
      for (const [suffix, body] of [
        ['cancel', {}],
        ['approvals/call-1', { decision: 'approve' }],
      ] as const) {
        expect(
          (
            await bff.request(`/v1/runs/${created.id}/${suffix}`, {
              context,
              method: 'POST',
              body,
            })
          ).status,
        ).toBe(404);
      }
      const crossCreate = await requestRun(bff, own.id, '任务一', 'shared-key', context);
      expect(crossCreate.status).toBe(404);
      const theirRun = await requestRun(bff, other.id, '任务一', 'shared-key', context);
      expect(theirRun.status).toBe(201);
      expect((await bodyRun(theirRun)).id).not.toBe(created.id);
    }
    expect(agent.createRun).toHaveBeenCalledTimes(3);
    expect(agent.getRun).not.toHaveBeenCalled();
    expect(agent.cancelRun).not.toHaveBeenCalled();
    expect(agent.decideApproval).not.toHaveBeenCalled();
  });

  it('并发提交相同键只向上游发一次，后续任务复用已绑定的上游会话', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => requestRun(bff, own.id, '任务一', 'retry')),
    );
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    const runs = await Promise.all(responses.map(bodyRun));
    expect(new Set(runs.map(({ id }) => id))).toEqual(new Set(['run-1']));
    expect(runs[0]).toEqual({
      id: 'run-1',
      sessionId: own.id,
      input: '任务一',
      status: 'queued',
      createdAt: '2026-01-01T00:00:00.000Z',
      lastSeq: 0,
    });
    expect(agent.createRun).toHaveBeenCalledTimes(1);
    const changed = await requestRun(bff, own.id, '任务二', 'retry');
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: { code: 'idempotency_conflict' } });

    const other = await session(bff);
    expect((await requestRun(bff, other.id, '任务一', 'retry')).status).toBe(409);

    expect((await requestRun(bff, own.id, '任务二', 'next')).status).toBe(201);
    expect(agent.createRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ upstreamSessionId: 'session-1' }),
    );
    const listing = await bff.request(`/v1/runs?sessionId=${own.id}`);
    expect(await listing.json()).toMatchObject({ runs: [{ id: 'run-1' }, { id: 'run-2' }] });
  });

  it('上游响应丢失后保留创建意向，重启可用原键恢复并继续已有会话', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    agent.createRun.mockRejectedValueOnce(new AgentError(504, 'timeout', '任务服务响应超时', true));

    const timedOut = await requestRun(bff, own.id, '待确认任务', 'original');
    expect(timedOut.status).toBe(504);
    expect(await timedOut.json()).toMatchObject({ error: { code: 'timeout', retryable: true } });
    await bff.close();

    const resumed = await start(agent, path);
    expect(await workspace(resumed)).toBe(own.workspaceId);
    const list = await resumed.request(`/v1/sessions?workspaceId=${own.workspaceId}`);
    expect(await list.json()).toEqual({ sessions: [own] });
    agent.createRun.mockResolvedValueOnce({
      id: 'run-previous',
      upstreamSessionId: 'session-previous',
      status: 'completed',
      createdAt: new Date().toISOString(),
      lastSeq: 1,
      created: false,
    });
    const replay = await requestRun(resumed, own.id, '待确认任务', 'original', {
      ...identity,
      requestId: 'retry',
    });
    expect(replay.status).toBe(200);
    expect((await bodyRun(replay)).id).toBe('run-previous');
    expect(agent.createRun.mock.lastCall?.[0]).toMatchObject({
      context: { requestId: identity.requestId },
      idempotencyKey: 'original',
    });
    expect((await requestRun(resumed, own.id, '新任务', 'next')).status).toBe(201);
    expect(agent.createRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ upstreamSessionId: 'session-previous' }),
    );
  });

  it('响应丢失且原键也丢失时，换键提交先找回原运行，不重复创建', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const lost = new AgentError(504, 'timeout', '任务服务响应超时', true);
    agent.createRun.mockRejectedValueOnce(lost);
    expect((await requestRun(bff, own.id, '原任务', 'lost-key')).status).toBe(504);

    agent.createRun.mockRejectedValueOnce(lost);
    const pending = await requestRun(bff, own.id, '下一个任务', 'next-1');
    expect(pending.status).toBe(409);
    expect(await pending.json()).toMatchObject({
      error: { retryable: true, details: { reason: 'run_creation_pending' } },
    });

    const recovered = await requestRun(bff, own.id, '下一个任务', 'next-2');
    expect(recovered.status).toBe(409);
    expect(await recovered.json()).toMatchObject({
      error: { retryable: false, details: { reason: 'run_recovered', runId: 'run-1' } },
    });
    for (const [request] of agent.createRun.mock.calls) {
      expect(request).toMatchObject({ input: '原任务', idempotencyKey: 'lost-key' });
    }
    const listed = await bff.request(`/v1/runs?sessionId=${own.id}`);
    expect(await listed.json()).toMatchObject({ runs: [{ id: 'run-1', input: '原任务' }] });
    expect((await requestRun(bff, own.id, '下一个任务', 'next-3')).status).toBe(201);
  });

  it('待确认的创建被上游明确拒绝后，换键提交可以直接继续', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    agent.createRun.mockRejectedValueOnce(new AgentError(504, 'timeout', '任务服务响应超时', true));
    expect((await requestRun(bff, own.id, '原任务', 'lost-key')).status).toBe(504);
    agent.createRun.mockRejectedValueOnce(
      new AgentError(400, 'invalid_request', '上游拒绝了原任务', false),
    );
    const next = await requestRun(bff, own.id, '新任务', 'next');
    expect(next.status).toBe(201);
    expect((await bodyRun(next)).input).toBe('新任务');
  });

  it('待确认的创建在后台找回，重启后不需要原键', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    agent.createRun.mockRejectedValueOnce(new AgentError(504, 'timeout', '任务服务响应超时', true));
    expect((await requestRun(bff, own.id, '原任务', 'lost-key')).status).toBe(504);
    await bff.close();

    agent.createRun.mockRejectedValueOnce(
      new AgentError(502, 'upstream_unavailable', '任务服务暂时不可用', true),
    );
    const restarted = await start(agent, path, undefined, 10);
    await vi.waitFor(async () => {
      const listed = await restarted.request(`/v1/runs?sessionId=${own.id}`);
      expect(await listed.json()).toMatchObject({ runs: [{ id: 'run-1', input: '原任务' }] });
    });
    expect(agent.createRun).toHaveBeenCalledTimes(3);
    expect((await requestRun(restarted, own.id, '新任务', 'next')).status).toBe(201);
  });

  it('无法解析的请求路径返回 404，不算服务故障', async () => {
    const bff = await start(fixtures().agent);
    const { hostname, port } = new URL(bff.base);
    for (const path of ['//', '///v1/workspaces', '//a:b:c/', '/%']) {
      const status = await new Promise((resolve, reject) => {
        httpRequest(
          { hostname, port, path, headers: { 'x-edge-token': authToken } },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        )
          .once('error', reject)
          .end();
      });
      expect([path, status]).toEqual([path, expect.toBeOneOf([401, 404])]);
    }
  });

  it('工作区、会话和运行的数量有上限，超出时说明原因', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const create = (path: string, body: unknown) => bff.request(path, { method: 'POST', body });
    for (let index = 1; index < MAX_WORKSPACES; index++) {
      expect((await create('/v1/workspaces', { name: `工作区 ${index}` })).status).toBe(201);
    }
    const workspaces = await create('/v1/workspaces', { name: '再来一个' });
    expect(workspaces.status).toBe(409);
    expect(await workspaces.json()).toMatchObject({
      error: {
        details: { reason: 'quota_exceeded', resource: 'workspaces', limit: MAX_WORKSPACES },
      },
    });
    const colleague = { ...identity, subjectId: 'colleague' };
    await workspace(bff, colleague);
    const theirs = await bff.request('/v1/workspaces', {
      method: 'POST',
      body: { name: '同事的工作区' },
      context: colleague,
    });
    expect(theirs.status).toBe(201);

    for (let index = 0; index < MAX_SESSION_RUNS; index++) {
      expect((await requestRun(bff, own.id, '任务', `run-key-${index}`)).status).toBe(201);
    }
    const runs = await requestRun(bff, own.id, '任务', 'one-more');
    expect(runs.status).toBe(409);
    expect(await runs.json()).toMatchObject({
      error: { details: { reason: 'quota_exceeded', resource: 'runs' } },
    });
    expect((await requestRun(bff, own.id, '任务', 'run-key-0')).status).toBe(200);

    for (let index = 1; index < MAX_WORKSPACE_SESSIONS; index++) {
      const body = { workspaceId: own.workspaceId, title: '会话' };
      expect((await create('/v1/sessions', body)).status).toBe(201);
    }
    const sessions = await create('/v1/sessions', { workspaceId: own.workspaceId, title: '会话' });
    expect(sessions.status).toBe(409);
    expect(await sessions.json()).toMatchObject({
      error: { details: { reason: 'quota_exceeded', resource: 'sessions' } },
    });
  });

  it('同键重放返回当前运行状态，并保存已取得的终态', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const initial = await requestRun(bff, own.id, '门店销售汇总', 'same-key');
    expect(initial.status).toBe(201);
    const run = await bodyRun(initial);
    expect(run.status).toBe('queued');
    expect(agent.getRun).not.toHaveBeenCalled();
    agent.getRun.mockResolvedValueOnce({
      id: run.id,
      upstreamSessionId: 'session-1',
      status: 'completed',
      createdAt: run.createdAt,
      lastSeq: 8,
    });

    const replay = await requestRun(bff, own.id, run.input, 'same-key');
    expect(replay.status).toBe(200);
    expect(await bodyRun(replay)).toEqual({ ...run, status: 'completed', lastSeq: 8 });
    expect(agent.getRun).toHaveBeenCalledExactlyOnceWith(run.id);
    expect(agent.createRun).toHaveBeenCalledTimes(1);

    const again = await requestRun(bff, own.id, run.input, 'same-key');
    expect(again.status).toBe(200);
    expect(await bodyRun(again)).toEqual({ ...run, status: 'completed', lastSeq: 8 });
    expect(agent.getRun).toHaveBeenCalledTimes(1);
  });

  it('允许审批人提交决定，映射上游冲突，并保护取消后的状态', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const created = await bodyRun(await requestRun(bff, own.id, '任务', 'new'));
    const approvals = `/v1/runs/${created.id}/approvals/call-1`;
    const readOnly = { ...identity, scopes: ['runs:read'] };
    const approver = { ...identity, scopes: ['approvals:write'] };
    const writeOnly = { ...identity, scopes: ['runs:write'] };

    expect(
      (
        await bff.request(approvals, {
          context: readOnly,
          method: 'POST',
          body: { decision: 'approve' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await bff.request(approvals, {
          context: approver,
          method: 'POST',
          body: { decision: 'wrong' },
        })
      ).status,
    ).toBe(400);
    const approved = await bff.request(approvals, {
      context: approver,
      method: 'POST',
      body: { decision: 'approve' },
    });
    expect((await bodyRun(approved)).status).toBe('running');
    expect(agent.decideApproval).toHaveBeenCalledExactlyOnceWith(created.id, 'call-1', 'approve');

    agent.decideApproval.mockRejectedValueOnce(
      new AgentError(409, 'invalid_request', '工具调用已经确认', false, {
        upstreamCode: 'approval_conflict',
      }),
    );
    const conflict = await bff.request(approvals, {
      context: approver,
      method: 'POST',
      body: { decision: 'reject' },
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      error: {
        code: 'invalid_request',
        requestId: identity.requestId,
        details: { upstreamCode: 'approval_conflict' },
      },
    });

    const cancelPath = `/v1/runs/${created.id}/cancel`;
    expect((await bff.request(cancelPath, { context: readOnly, method: 'POST' })).status).toBe(403);
    expect(
      (
        await bodyRun(
          await bff.request(cancelPath, { context: writeOnly, method: 'POST', body: {} }),
        )
      ).status,
    ).toBe('cancelled');
    expect((await bodyRun(await bff.request(`/v1/runs/${created.id}`))).status).toBe('cancelled');
  });

  it('分页归档事件，同一运行的事件保存创建请求 ID 并可在重启后补读', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    const run = await bodyRun(await requestRun(bff, own.id, '归档任务', 'event-key'));
    const count = MAX_EVENT_BATCH_SIZE + 1;
    const source = Array.from({ length: count }, (_, index): Stage12EventEnvelope => ({
      version: 1,
      eventId: `${run.id}:${index + 1}`,
      eventType: index === count - 1 ? 'run.completed' : 'assistant.delta',
      seq: index + 1,
      occurredAt: '2026-01-01T00:00:00.000Z',
      requestId: identity.requestId,
      runId: run.id,
      tenantId: identity.tenantId,
      data: { content: String(index) },
    }));
    agent.readEvents.mockImplementation((_, after) =>
      Promise.resolve(source.slice(after, after + MAX_EVENT_BATCH_SIZE)),
    );
    const url = `/v1/runs/${run.id}/events`;
    const reader = { ...identity, requestId: 'request-2' };
    expect(await (await bff.request(`${url}?after=200`, { context: reader })).json()).toEqual({
      events: source.slice(200),
    });
    expect(await (await bff.request(url, { context: reader })).json()).toEqual({
      events: source.slice(0, 200),
    });
    expect(agent.readEvents).toHaveBeenLastCalledWith(
      run.id,
      0,
      expect.objectContaining({ requestId: identity.requestId }),
    );
    expect((await bff.request(`${url}?after=1&after=0`)).status).toBe(400);
    await bff.close();

    const resumed = await start(agent, path);
    expect(await (await resumed.request(`${url}?after=199`)).json()).toEqual({
      events: source.slice(199),
    });
    expect(await (await resumed.request(`${url}?after=201`)).json()).toEqual({ events: [] });
    expect((await bodyRun(await resumed.request(`/v1/runs/${run.id}`))).status).toBe('completed');
    expect(agent.readEvents).toHaveBeenCalledTimes(2);
  });
});

const question = '上海住宿每晚上限是多少？';
const quote = '🏨 上海住宿每晚上限 650 元。';
const citation = {
  sourceId: 'travel',
  title: '差旅办法',
  version: 1,
  chunkId: 'travel-1',
  start: 3,
  end: 3 + Array.from(quote).length,
  quote,
};

function mockKnowledge() {
  const document = {
    sourceId: citation.sourceId,
    title: citation.title,
    activeVersion: 1,
    versions: [{ version: 1, chunkCount: 1, createdAt: '2026-01-01T00:00:00Z' }],
  };
  const plan: Stage12KnowledgePlan = {
    answerId: 'answer-1',
    question,
    tool: 'save_note',
    arguments: { title: '报销笔记', content: '每晚 650 元。来源「差旅办法」版本 1。' },
    citations: [citation],
  };
  const knowledge = {
    list: vi.fn<KnowledgeApi['list']>(() => Promise.resolve([document])),
    importDocument: vi.fn<KnowledgeApi['importDocument']>(() => Promise.resolve(document)),
    readVersion: vi.fn<KnowledgeApi['readVersion']>(() =>
      Promise.resolve({
        sourceId: document.sourceId,
        title: document.title,
        version: 1,
        text: `📚\n\n${quote}`,
      }),
    ),
    rollback: vi.fn<KnowledgeApi['rollback']>(() => Promise.resolve(document)),
    search: vi.fn<KnowledgeApi['search']>(() =>
      Promise.resolve({
        answerId: plan.answerId,
        question,
        status: 'answered',
        answer: '650 元。',
        citations: [citation],
      }),
    ),
    plan: vi.fn<KnowledgeApi['plan']>((_workspace, answerId, title) => {
      if (answerId !== plan.answerId) return Promise.reject(notFound());
      return Promise.resolve({ ...plan, arguments: { ...plan.arguments, title } });
    }),
  };
  return { knowledge, document, plan };
}

describe('Stage 12 BFF 知识入口', () => {
  it('逐条映射知识端点，只转发已验证的工作区和原 Edge 上下文', async () => {
    const { agent } = fixtures();
    const { knowledge, document, plan } = mockKnowledge();
    const bff = await start(agent, ':memory:', knowledge);
    const workspaceId = await workspace(bff);
    const read = { ...identity, scopes: ['runs:read'] };
    const workspaceFor = (context: Stage12RequestContext) => ({
      workspaceId,
      edgeContext: Buffer.from(JSON.stringify(context)).toString('base64url'),
    });
    const text = `📚\n\n${quote}`;
    const list = await bff.request(`/v1/knowledge/documents?workspaceId=${workspaceId}`, {
      context: read,
    });
    expect(await list.json()).toEqual({ documents: [document], canWrite: false });
    expect(knowledge.list).toHaveBeenCalledWith(workspaceFor(read));

    const imported = await bff.request('/v1/knowledge/documents', {
      method: 'POST',
      headers: { 'x-knowledge-token': 'client-guess' },
      body: { workspaceId, title: ' 差旅办法 ', text },
    });
    expect(imported.status).toBe(201);
    expect(await imported.json()).toEqual({ document });
    expect(knowledge.importDocument).toHaveBeenCalledWith(workspaceFor(identity), '差旅办法', text);

    const original = await bff.request(
      `/v1/knowledge/documents/travel?workspaceId=${workspaceId}&version=1`,
    );
    expect(original.status).toBe(200);
    expect(await original.json()).toMatchObject({ text });
    expect(knowledge.readVersion).toHaveBeenCalledWith(workspaceFor(identity), 'travel', 1);

    const rollback = await bff.request('/v1/knowledge/documents/travel/rollback', {
      method: 'POST',
      body: { workspaceId, version: 1 },
    });
    expect(await rollback.json()).toEqual({ document });
    expect(knowledge.rollback).toHaveBeenCalledWith(workspaceFor(identity), 'travel', 1);

    const search = await bff.request('/v1/knowledge/search', {
      method: 'POST',
      context: read,
      body: { workspaceId, question: ` ${question} ` },
    });
    expect(await search.json()).toMatchObject({ status: 'answered', citations: [citation] });
    expect(knowledge.search).toHaveBeenCalledWith(workspaceFor(read), question);

    const preview = await bff.request('/v1/knowledge/plans', {
      method: 'POST',
      context: read,
      body: { workspaceId, answerId: plan.answerId, title: plan.arguments.title },
    });
    expect(await preview.json()).toEqual({ plan });
    expect(knowledge.plan).toHaveBeenCalledWith(
      workspaceFor(read),
      plan.answerId,
      plan.arguments.title,
    );
    expect(agent.createRun).not.toHaveBeenCalled();
  });

  it('在调用知识服务之前拒绝越权、无效请求和不存在的路由', async () => {
    const { agent } = fixtures();
    const { knowledge } = mockKnowledge();
    const bff = await start(agent, ':memory:', knowledge);
    const workspaceId = await workspace(bff);
    const scoped = { ...identity, scopes: ['runs:read'] };
    const listUrl = `/v1/knowledge/documents?workspaceId=${workspaceId}`;
    for (const context of [
      { ...identity, subjectId: 'other' },
      { ...identity, tenantId: 'other' },
    ]) {
      expect((await bff.request(listUrl, { context })).status).toBe(404);
    }
    expect(
      (await bff.request(listUrl, { context: { ...identity, scopes: ['runs:write'] } })).status,
    ).toBe(403);
    expect(
      (
        await bff.request('/v1/knowledge/documents', {
          method: 'POST',
          context: scoped,
          body: { workspaceId, title: citation.title, text: quote },
        })
      ).status,
    ).toBe(403);
    expect((await bff.request(`${listUrl}&workspaceId=${workspaceId}`)).status).toBe(400);
    expect(
      (await bff.request(`/v1/knowledge/documents/travel?workspaceId=${workspaceId}&version=1.5`))
        .status,
    ).toBe(400);
    expect(
      (
        await bff.request('/v1/knowledge/documents', {
          method: 'POST',
          body: { workspaceId, title: citation.title, text: '🏨'.repeat(8001) },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await bff.request('/v1/knowledge/plans', {
          method: 'POST',
          body: { workspaceId, answerId: 'answer-1', title: '笔记', citations: [citation] },
        })
      ).status,
    ).toBe(400);
    expect((await bff.request('/v1/knowledge/unknown')).status).toBe(404);
    for (const operation of Object.values(knowledge)) expect(operation).not.toHaveBeenCalled();
  });

  it('知识服务未配置时 G2 照常运行', async () => {
    const { agent } = fixtures();
    const bff = await start(agent);
    const own = await session(bff);
    const unavailable = await bff.request(`/v1/knowledge/documents?workspaceId=${own.workspaceId}`);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({
      error: { code: 'upstream_unavailable', retryable: true },
    });
    expect((await requestRun(bff, own.id, '普通任务', 'normal')).status).toBe(201);
  });

  it('升级旧数据库时保留普通运行及幂等记录的原输入', async () => {
    const { agent } = fixtures();
    const path = await databasePath();
    const bff = await start(agent, path);
    const own = await session(bff);
    const created = await requestRun(bff, own.id, '原有普通运行', 'legacy-key');
    const run = await bodyRun(created);
    await bff.close();
    const db = new DatabaseSync(path);
    try {
      db.exec(
        'ALTER TABLE runs DROP COLUMN knowledgeNote; ALTER TABLE run_requests DROP COLUMN knowledgeKey',
      );
    } finally {
      db.close();
    }
    const restarted = await start(agent, path, mockKnowledge().knowledge);
    const replay = await requestRun(restarted, own.id, '原有普通运行', 'legacy-key');
    expect(replay.status).toBe(200);
    expect(await bodyRun(replay)).toMatchObject({ id: run.id, input: '原有普通运行' });
    expect(agent.createRun).toHaveBeenCalledTimes(1);
  });

  it('使用会话工作区重建计划，生成专用输入，保持审批与回放同一版本', async () => {
    const { agent } = fixtures();
    const { knowledge, plan } = mockKnowledge();
    const path = await databasePath();
    const bff = await start(agent, path, knowledge);
    const own = await session(bff);
    const selected = { answerId: plan.answerId, title: ' 新笔记标题 ' };
    const expected = { ...plan, arguments: { ...plan.arguments, title: selected.title.trim() } };
    const submit = {
      method: 'POST',
      body: { sessionId: own.id, knowledge: selected },
      key: 'plan-submit',
    };
    const response = await bff.request('/v1/runs', submit);
    expect(response.status).toBe(201);
    const created = await bodyRun(response);
    expect(created).toMatchObject({ input: question, knowledgePlan: expected });
    expect(knowledge.plan).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: own.workspaceId }),
      plan.answerId,
      expected.arguments.title,
    );
    expect(agent.createRun.mock.lastCall?.[0].input).toBe(
      `${KNOWLEDGE_MARKER} ${Buffer.from(JSON.stringify(expected)).toString('base64url')}`,
    );
    const approvalUrl = `/v1/runs/${created.id}/approvals/save-note`;
    expect(
      (
        await bff.request(approvalUrl, {
          context: { ...identity, scopes: ['approvals:write'] },
          method: 'POST',
          body: { decision: 'approve' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await bff.request(`/v1/runs/${created.id}/cancel`, {
          context: { ...identity, scopes: ['runs:write'] },
          method: 'POST',
        })
      ).status,
    ).toBe(403);
    expect(agent.cancelRun).not.toHaveBeenCalled();
    expect(
      (
        await bff.request(approvalUrl, {
          method: 'POST',
          body: { decision: 'approve', arguments: { content: '替换正文' } },
        })
      ).status,
    ).toBe(400);
    expect(agent.decideApproval).not.toHaveBeenCalled();
    expect(
      (
        await bff.request(approvalUrl, {
          method: 'POST',
          body: { decision: 'approve' },
        })
      ).status,
    ).toBe(200);
    expect(agent.decideApproval).toHaveBeenCalledWith(created.id, 'save-note', 'approve');
    await bff.close();

    const restarted = await start(agent, path);
    const replayed = await restarted.request('/v1/runs', submit);
    expect(replayed.status).toBe(200);
    expect(await bodyRun(replayed)).toMatchObject({
      id: created.id,
      input: question,
      knowledgePlan: expected,
    });
    const history = await restarted.request(`/v1/runs?sessionId=${own.id}`);
    expect(await history.json()).toMatchObject({
      runs: [{ id: created.id, knowledgePlan: expected }],
    });
    const conflict = await restarted.request('/v1/runs', {
      ...submit,
      body: { sessionId: own.id, knowledge: { ...selected, title: '不同标题' } },
    });
    expect(conflict.status).toBe(409);
    expect(agent.createRun).toHaveBeenCalledTimes(1);
    expect(knowledge.plan).toHaveBeenCalledTimes(1);
  });

  it('知识请求的超时重试保留原计划，拒绝伪造及缺少读取权限的重试', async () => {
    const { agent } = fixtures();
    const { knowledge, plan } = mockKnowledge();
    const path = await databasePath();
    const bff = await start(agent, path, knowledge);
    const own = await session(bff);
    const selected = { answerId: plan.answerId, title: '一条笔记' };
    const submit = {
      method: 'POST',
      body: { sessionId: own.id, knowledge: selected },
      key: 'plan-submit',
    };
    const writeOnly = { ...identity, scopes: ['runs:write'] };
    expect((await bff.request('/v1/runs', { ...submit, context: writeOnly })).status).toBe(403);
    expect(
      (await bff.request('/v1/runs', { ...submit, body: { ...submit.body, input: '普通请求' } }))
        .status,
    ).toBe(400);
    expect(
      (
        await bff.request('/v1/runs', {
          ...submit,
          body: { ...submit.body, knowledge: { ...selected, tool: 'save_note' } },
        })
      ).status,
    ).toBe(400);
    expect(
      (await requestRun(bff, own.id, `用户文本 ${KNOWLEDGE_MARKER} dGVzdA`, 'marker')).status,
    ).toBe(400);
    expect(knowledge.plan).not.toHaveBeenCalled();
    expect(agent.createRun).not.toHaveBeenCalled();

    agent.createRun.mockRejectedValueOnce(new AgentError(504, 'timeout', '任务服务响应超时', true));
    expect((await bff.request('/v1/runs', submit)).status).toBe(504);
    const first = agent.createRun.mock.lastCall?.[0];
    await bff.close();

    const restarted = await start(agent, path);
    expect((await restarted.request('/v1/runs', { ...submit, context: writeOnly })).status).toBe(
      403,
    );
    const retryContext = { ...identity, requestId: 'retry-id' };
    const retry = await restarted.request('/v1/runs', { ...submit, context: retryContext });
    expect(retry.status).toBe(201);
    expect(agent.createRun.mock.lastCall?.[0]).toEqual(first);
    expect(knowledge.plan).toHaveBeenCalledTimes(1);
  });

  it('计划超出 8000 字符时完整拒绝，允许使用同一个键修正后提交', async () => {
    const { agent } = fixtures();
    const { knowledge, plan } = mockKnowledge();
    const bff = await start(agent, ':memory:', knowledge);
    const own = await session(bff);
    const title = '笔记';
    const submit = {
      method: 'POST',
      body: { sessionId: own.id, knowledge: { answerId: plan.answerId, title } },
      key: 'too-long',
    };
    knowledge.plan.mockResolvedValueOnce({
      ...plan,
      arguments: { title, content: '🏨'.repeat(999) },
      citations: Array.from({ length: 50 }, () => citation),
    });
    const rejected = await bff.request('/v1/runs', submit);
    expect(rejected.status).toBe(400);
    expect(agent.createRun).not.toHaveBeenCalled();
    knowledge.plan.mockRejectedValueOnce(
      new BffError(503, 'upstream_unavailable', '知识服务暂不可用', true),
    );
    expect((await bff.request('/v1/runs', submit)).status).toBe(503);
    expect((await bff.request('/v1/runs', submit)).status).toBe(201);
  });
});
