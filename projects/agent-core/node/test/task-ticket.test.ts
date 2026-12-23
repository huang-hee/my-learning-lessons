import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Stage12AgentSnapshot } from '../../../../packages/contracts/src/agent-project.ts';
import { startMockLlm, type MockLlmServer } from '../../../../packages/mock-llm/src/index.ts';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createHttpServer } from '../src/http/server.ts';
import { readSseData } from '../src/llm/sse.ts';
import { recoverUnfinishedRuns } from '../src/runner/recovery.ts';
import { listEventsAfter } from '../src/store/events.ts';

const plan = {
  title: '上海住宿超标复核',
  description: '每晚 680 元，超过上限 30 元，请补充说明。',
  scenario: 'normal',
};
const taskInput = encodePlan('task-ticket', plan);
const headers = { Authorization: 'Bearer agent-test', 'Content-Type': 'application/json' };

type Run = {
  id: string;
  session_id: string;
  status: string;
  output: string | null;
  agent_snapshot?: Stage12AgentSnapshot;
};
type Event = { seq: number; type: string; run_id: string; data: Record<string, unknown> };
type RecordedRequest = {
  messages: { role: string; content: unknown }[];
  tools: { function: { name: string } }[];
};

let mock: MockLlmServer;
let app: App;
let server: Server;
let directory: string;
let url: string;

beforeAll(async () => {
  mock = await startMockLlm();
});

afterAll(async () => {
  await mock.close();
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'agent-ticket-test-'));
  await start();
});

afterEach(async () => {
  await stop();
  rmSync(directory, { recursive: true, force: true });
});

async function start(): Promise<void> {
  app = createApp(
    loadConfig({
      DB_PATH: join(directory, 'agent.sqlite'),
      API_KEYS: 'agent-test',
      LLM_BASE_URL: mock.baseUrl,
    }),
  );
  recoverUnfinishedRuns(app);
  server = createHttpServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function stop(): Promise<void> {
  app.activeRuns.abortAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  app.db.close();
}

function encodePlan(scenario: string, value: unknown): string {
  const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `[[scenario:${scenario}]] ${encoded}`;
}

async function readRun(response: Response, status: number): Promise<Run> {
  expect(response.status).toBe(status);
  return ((await response.json()) as { run: Run }).run;
}

function postRun(body: object, idempotencyKey?: string): Promise<Response> {
  return fetch(`${url}/v1/runs`, {
    method: 'POST',
    headers: { ...headers, ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify(body),
  });
}

function create(input: string, idempotencyKey?: string): Promise<Response> {
  return postRun({ input }, idempotencyKey);
}

function createProject(
  input: string,
  snapshot: unknown,
  idempotencyKey?: string,
  sessionId?: string,
): Promise<Response> {
  return postRun(
    { session_id: sessionId, project_run: { input, agent_snapshot: snapshot } },
    idempotencyKey,
  );
}

function decide(
  runId: string,
  callId: string,
  decision: 'approve' | 'reject',
  args?: unknown,
): Promise<Response> {
  return fetch(`${url}/v1/runs/${runId}/approvals/${callId}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ decision, arguments: args }),
  });
}

async function waitFor(runId: string, status: string): Promise<Run> {
  let latest: Run | undefined;
  await expect
    .poll(async () => {
      latest = await readRun(await fetch(`${url}/v1/runs/${runId}`, { headers }), 200);
      return latest.status;
    })
    .toBe(status);
  return latest!;
}

async function replay(runId: string, after = 0): Promise<Event[]> {
  const response = await fetch(`${url}/v1/runs/${runId}/events?after=${after}`, { headers });
  expect(response.status).toBe(200);
  const events: Event[] = [];
  for await (const data of readSseData(response.body!)) events.push(JSON.parse(data) as Event);
  return events;
}

async function modelRequests(input: string): Promise<RecordedRequest[]> {
  const response = await fetch(`${mock.url}/_mock/requests?contains=${encodeURIComponent(input)}`);
  const body = (await response.json()) as { requests: RecordedRequest[] };
  return body.requests;
}

async function requestedToolNames(input: string): Promise<string[][]> {
  return (await modelRequests(input)).map((request) =>
    request.tools.map((tool) => tool.function.name),
  );
}

function waitingCall(runId: string): string {
  const waiting = listEventsAfter(app.db, runId, 0, 100).find(
    ({ type }) => type === 'tool.approval_required',
  );
  const callId = waiting?.data.call_id;
  if (typeof callId !== 'string') throw new Error('工单计划没有记录审批调用 ID');
  expect(waiting?.data).toEqual({
    call_id: callId,
    name: 'request_ticket',
    arguments: plan,
  });
  return callId;
}

describe('工单计划', () => {
  it('拒绝无有效计划的保留标记，模型没有收到请求', async () => {
    const input = encodePlan('task-ticket', { ...plan, scenario: 'unknown' });
    expect((await create(input)).status).toBe(400);
    expect(await requestedToolNames(input)).toEqual([]);
  });

  it('重放相同计划和决定时保留运行及审批 ID，授权结果可独立续传', async () => {
    const run = await readRun(await create(taskInput, 'ticket-approval'), 201);
    const repeated = await readRun(await create(taskInput, 'ticket-approval'), 200);
    expect(repeated.id).toBe(run.id);
    await waitFor(run.id, 'waiting_approval');
    const callId = waitingCall(run.id);
    expect(listEventsAfter(app.db, run.id, 0, 100).map(({ type }) => type)).toEqual([
      'run.started',
      'tool.requested',
      'tool.approval_required',
    ]);
    expect((await decide(run.id, callId, 'approve', { ...plan, scenario: 'slow' })).status).toBe(
      400,
    );
    await readRun(await decide(run.id, callId, 'approve'), 200);
    expect((await waitFor(run.id, 'completed')).output).toContain('已获准提交');
    await readRun(await decide(run.id, callId, 'approve'), 200);
    expect((await decide(run.id, callId, 'approve', plan)).status).toBe(400);
    expect((await decide(run.id, callId, 'reject')).status).toBe(409);
    expect(await requestedToolNames(taskInput)).toEqual([['request_ticket'], []]);

    const events = await replay(run.id);
    expect(events.filter(({ type }) => type.startsWith('tool.'))).toMatchObject([
      {
        type: 'tool.requested',
        run_id: run.id,
        data: { call_id: callId, name: 'request_ticket', arguments: plan },
      },
      {
        type: 'tool.approval_required',
        data: { call_id: callId, name: 'request_ticket', arguments: plan },
      },
      {
        type: 'tool.approval_resolved',
        data: { call_id: callId, decision: 'approve', arguments: plan },
      },
      { type: 'tool.completed', data: { call_id: callId, result: { approved: true } } },
    ]);
    const decision = events.find(({ type }) => type === 'tool.approval_resolved')!;
    expect(await replay(run.id, decision.seq)).toEqual(
      events.filter(({ seq }) => seq > decision.seq),
    );
    expect(events.find(({ type }) => type === 'tool.completed')?.data).toEqual({
      call_id: callId,
      result: { approved: true },
    });
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM notes').get()?.count).toBe(0);
  });

  it('重启后可拒绝同一个待审批调用，拒绝没有授权结果', async () => {
    const run = await readRun(await create(taskInput), 201);
    await waitFor(run.id, 'waiting_approval');
    const callId = waitingCall(run.id);
    await stop();
    await start();
    await readRun(await decide(run.id, callId, 'reject'), 200);
    expect(await waitFor(run.id, 'completed')).toMatchObject({ output: '工单申请未获批准。' });
    const tools = (await replay(run.id)).filter(({ type }) => type.startsWith('tool.'));
    expect(tools.map(({ type }) => type)).toEqual([
      'tool.requested',
      'tool.approval_required',
      'tool.approval_resolved',
      'tool.failed',
    ]);
    expect(tools.at(-1)?.data).toMatchObject({ call_id: callId, error: { code: 'tool_rejected' } });
  });

  it('已记录批准但还没有授权结果时重启，沿用原审批补全结果', async () => {
    const run = await readRun(await create(taskInput, 'ticket-recovery'), 201);
    await waitFor(run.id, 'waiting_approval');
    const callId = waitingCall(run.id);
    app.bus.subscribe(run.id, (event) => {
      if (event.type === 'tool.approval_resolved') app.activeRuns.abort(run.id);
    });
    await readRun(await decide(run.id, callId, 'approve'), 200);
    expect(listEventsAfter(app.db, run.id, 0, 100).at(-1)?.type).toBe('tool.approval_resolved');
    await stop();
    await start();
    const repeated = await readRun(await create(taskInput, 'ticket-recovery'), 200);
    expect(repeated.id).toBe(run.id);

    await waitFor(run.id, 'completed');
    const tools = (await replay(run.id)).filter(({ type }) => type.startsWith('tool.'));
    expect(tools.map(({ type }) => type)).toEqual([
      'tool.requested',
      'tool.approval_required',
      'tool.approval_resolved',
      'tool.completed',
    ]);
    expect(tools.at(-1)?.data).toEqual({ call_id: callId, result: { approved: true } });
  });

  it('普通输入与 G3 知识笔记保留原工具列表，知识笔记仍执行原审批', async () => {
    const ordinary = '普通对话继续使用原有工具';
    const normalRun = await readRun(await create(ordinary), 201);
    await waitFor(normalRun.id, 'completed');
    expect(await requestedToolNames(ordinary)).toEqual([['calculator', 'save_note', 'slow_task']]);

    const args = { title: '周末支持时间', content: '9 至 18 点。' };
    const input = encodePlan('knowledge-note', {
      answerId: 'ans_1',
      question: '周末几点能联系到支持？',
      tool: 'save_note',
      arguments: args,
      citations: [
        {
          sourceId: 'src_1',
          title: '值班手册',
          version: 2,
          chunkId: 'chunk_1',
          start: 0,
          end: Array.from(args.content).length,
          quote: args.content,
        },
      ],
    });
    const noteRun = await readRun(await create(input), 201);
    await waitFor(noteRun.id, 'waiting_approval');
    const required = listEventsAfter(app.db, noteRun.id, 0, 100).at(-1);
    expect(required).toMatchObject({
      type: 'tool.approval_required',
      data: { name: 'save_note', arguments: args },
    });
    await readRun(await decide(noteRun.id, required!.data.call_id as string, 'approve'), 200);
    await waitFor(noteRun.id, 'completed');
    expect(await requestedToolNames(input)).toEqual([
      ['calculator', 'save_note', 'slow_task'],
      ['calculator', 'save_note', 'slow_task'],
    ]);
    expect(app.db.prepare('SELECT title, content FROM notes').get()).toEqual(args);
  });
});

describe('Agent 版本快照', () => {
  const snapshot: Stage12AgentSnapshot = {
    projectId: 'c4fb1b28-f19c-4565-8f38-b19e53193190',
    projectName: '差旅核对助手',
    version: 1,
    instructions: '按制度解释结论。',
    tools: ['calculator'],
  };

  it('以 system 消息和受限工具声明请求模型，模型越过声明也不能触发审批或写笔记', async () => {
    const input = '核对旅费并保存 [[scenario:parallel-tools]]';
    const run = await readRun(await createProject(input, snapshot, 'snapshot-1'), 201);
    expect(run.agent_snapshot).toEqual(snapshot);
    expect((await waitFor(run.id, 'completed')).output).toContain('结果是 3，笔记没有保存');
    const model = await modelRequests(input);
    expect(model).toHaveLength(2);
    for (const step of model) {
      expect(step.messages[0]).toEqual({ role: 'system', content: snapshot.instructions });
      expect(step.tools.map(({ function: tool }) => tool.name)).toEqual(['calculator']);
    }
    const tools = (await replay(run.id)).filter(({ type }) => type.startsWith('tool.'));
    expect(tools.map(({ type }) => type)).toEqual([
      'tool.requested',
      'tool.completed',
      'tool.requested',
      'tool.failed',
    ]);
    expect(tools[1]?.data.result).toEqual({ value: 3 });
    expect(tools[2]?.data.name).toBe('save_note');
    expect(tools[3]?.data).toMatchObject({ error: { code: 'tool_not_allowed' } });
    expect((await decide(run.id, tools[2]!.data.call_id as string, 'approve')).status).toBe(409);
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM notes').get()?.count).toBe(0);
  });

  it('零工具仍能返回文本并拦住模型主动发起的工具调用', async () => {
    const call = {
      name: 'calculator',
      arguments: { expression: '1 + 2' },
      ignoresMissingTools: true,
    };
    const input = `按纯文本回答 [[scenario:call-tool]] ${JSON.stringify(call)}`;
    const run = await readRun(await createProject(input, { ...snapshot, tools: [] }), 201);
    await waitFor(run.id, 'completed');
    expect(await requestedToolNames(input)).toEqual([[], []]);
    const events = await replay(run.id);
    expect(events.find(({ type }) => type === 'tool.failed')?.data).toMatchObject({
      error: { code: 'tool_not_allowed' },
    });
    expect(events.some(({ type }) => type === 'tool.completed')).toBe(false);
  });

  it('允许的保存工具仍先审批，同一会话后续运行可带另一版配置', async () => {
    const session = await readRun(await createProject('旧版会话对话', snapshot), 201);
    await waitFor(session.id, 'completed');
    const input = '复核后保存 [[scenario:tool-approval]]';
    const published = {
      ...snapshot,
      version: 2,
      instructions: '经审批后保存笔记。',
      tools: ['calculator', 'save_note'],
    };
    const run = await readRun(
      await createProject(input, published, undefined, session.session_id),
      201,
    );
    expect(run.agent_snapshot).toEqual(published);
    await waitFor(run.id, 'waiting_approval');
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM notes').get()?.count).toBe(0);
    const required = listEventsAfter(app.db, run.id, 0, 100).at(-1);
    expect(required).toMatchObject({ type: 'tool.approval_required', data: { name: 'save_note' } });
    await readRun(await decide(run.id, required!.data.call_id as string, 'approve'), 200);
    expect((await waitFor(run.id, 'completed')).output).toBe('已保存');
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM notes').get()?.count).toBe(1);
    const model = await modelRequests(input);
    expect(model).toHaveLength(2);
    for (const { messages, tools } of model) {
      expect(messages.filter(({ role }) => role === 'system')).toEqual([
        { role: 'system', content: published.instructions },
      ]);
      expect(tools.map(({ function: tool }) => tool.name)).toEqual(published.tools);
    }
    expect(
      (await readRun(await fetch(`${url}/v1/runs/${session.id}`, { headers }), 200)).agent_snapshot,
    ).toEqual(snapshot);
  });

  it('重启后保留原快照与幂等映射，变更工具、指令或版本返回冲突', async () => {
    const input = '重启时保持当前版本 [[scenario:tool-approval]]';
    const frozen: Stage12AgentSnapshot = { ...snapshot, tools: ['save_note'] };
    const run = await readRun(await createProject(input, frozen, 'frozen'), 201);
    await waitFor(run.id, 'waiting_approval');
    await stop();
    await start();
    const same = await readRun(await createProject(input, frozen, 'frozen'), 200);
    expect(same).toMatchObject({
      id: run.id,
      status: 'failed',
      agent_snapshot: frozen,
      error: { code: 'server_restarted' },
    });
    for (const changed of [
      { ...frozen, tools: ['calculator'] },
      { ...frozen, instructions: '新指令。' },
      { ...frozen, version: 2 },
      undefined,
    ]) {
      const response =
        changed === undefined
          ? await create(input, 'frozen')
          : await createProject(input, changed, 'frozen');
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'idempotency_conflict' } });
    }
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM notes').get()?.count).toBe(0);
    expect(await modelRequests(input)).toHaveLength(1);
  });

  it('校验快照全部字段，拒绝用快照触发内部计划', async () => {
    const input = '格式校验请求';
    for (const invalid of [
      undefined,
      null,
      { ...snapshot, projectId: 'unknown' },
      { ...snapshot, projectName: '用'.repeat(49) },
      { ...snapshot, instructions: undefined },
      { ...snapshot, instructions: ' 多余空白 ' },
      { ...snapshot, instructions: '指'.repeat(2001) },
      { ...snapshot, version: 0 },
      { ...snapshot, tools: ['calculator', 'calculator'] },
      { ...snapshot, tools: ['request_ticket'] },
      { ...snapshot, allowApproval: false },
    ]) {
      const response = await createProject(input, invalid);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { details: { fields: ['project_run.agent_snapshot'] } },
      });
    }
    const ticketInput = encodePlan('task-ticket', { ...plan, title: '用快照发起工单' });
    for (const internalInput of [ticketInput, '[[scenario:knowledge-note]] e30']) {
      const response = await createProject(internalInput, snapshot);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { details: { fields: ['project_run.input'] } },
      });
      expect(await modelRequests(internalInput)).toEqual([]);
    }
    expect(await modelRequests(input)).toEqual([]);
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM runs').get()?.count).toBe(0);
  });

  it('版本化请求混入普通字段时拒绝，且不会创建普通运行', async () => {
    const input = '混用请求体时不能执行 [[scenario:tool-auto]]';
    const projectRun = { input, agent_snapshot: snapshot };
    for (const [body, field] of [
      [{ input, project_run: projectRun }, 'input'],
      [{ input, agent_snapshot: snapshot }, 'agent_snapshot'],
      [{ project_run: projectRun, agent_snapshot: snapshot }, 'agent_snapshot'],
      [{ project_run: null }, 'project_run'],
      [{ project_run: { agent_snapshot: snapshot } }, 'project_run.input'],
    ] as const) {
      const response = await postRun(body, 'project-envelope');
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { details: { fields: [field] } } });
    }
    expect(await modelRequests(input)).toEqual([]);
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM runs').get()?.count).toBe(0);
  });

  it('升级已有数据库后，旧运行省略快照且原幂等键仍可重试', async () => {
    const input = '旧版运行原请求';
    const legacy = await readRun(await create(input, 'legacy'), 201);
    await waitFor(legacy.id, 'completed');
    app.db.exec(
      'ALTER TABLE runs DROP COLUMN agent_snapshot; DROP INDEX notes_owner; PRAGMA user_version = 1',
    );
    await stop();
    await start();
    const replay = await readRun(await create(input, 'legacy'), 200);
    expect(replay).toMatchObject({ id: legacy.id, status: 'completed' });
    expect(replay).not.toHaveProperty('agent_snapshot');
    const next = await readRun(await createProject('升级后新运行', snapshot), 201);
    expect((await waitFor(next.id, 'completed')).agent_snapshot).toEqual(snapshot);
  });

  it('快照里有已经下线的工具时，历史任务仍能读出来', async () => {
    const run = await readRun(await createProject('下线工具', snapshot), 201);
    await waitFor(run.id, 'completed');
    const stored = JSON.stringify({ ...snapshot, tools: ['calculator', 'retired_tool'] });
    app.db.prepare('UPDATE runs SET agent_snapshot = ? WHERE id = ?').run(stored, run.id);
    expect((await waitFor(run.id, 'completed')).agent_snapshot).toMatchObject({
      tools: ['calculator', 'retired_tool'],
    });
    // 新提交的快照仍然严格校验
    const rejected = await createProject('下线工具', JSON.parse(stored));
    expect(rejected.status).toBe(400);
  });
});
