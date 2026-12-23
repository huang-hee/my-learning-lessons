import type {
  Stage12AgentProject,
  Stage12AgentProjectListResponse,
  Stage12AgentProjectResponse,
  Stage12RequestContext,
} from '@mll/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentClient } from '../src/agent.ts';
import {
  MAX_PROJECT_VERSIONS,
  MAX_WORKSPACE_PROJECTS,
  ProjectStore,
} from '../src/agent-project-store.ts';
import { createBffApp } from '../src/app.ts';

const identity: Stage12RequestContext = {
  requestId: 'project-request',
  tenantId: 'tenant-a',
  subjectId: 'user-a',
  scopes: ['runs:read', 'runs:write'],
};
const token = 'test-project-internal';
const collection = '/v1/agent-projects';
const baseConfig = { instructions: '核对报销金额', tools: ['calculator'] } as const;
const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function start(databasePath = ':memory:') {
  const agent = {
    createRun: vi.fn<AgentClient['createRun']>(),
    getRun: vi.fn<AgentClient['getRun']>(),
    decideApproval: vi.fn<AgentClient['decideApproval']>(),
    cancelRun: vi.fn<AgentClient['cancelRun']>(),
    readEvents: vi.fn<AgentClient['readEvents']>(),
  };
  const app = createBffApp({
    databasePath,
    internalToken: token,
    agent,
    realtimeUrl: 'http://127.0.0.1:1',
    apiKey: 'test-project-upstream',
    allowedOrigins: [],
  });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务未绑定端口');
  const base = `http://127.0.0.1:${address.port}`;
  const close = async () => {
    if (app.server.listening) await app.close();
  };
  cleanup.push(close);

  async function request(path: string, body?: unknown, context = identity): Promise<Response> {
    return fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
        'x-edge-token': token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function workspace(context = identity): Promise<string> {
    const response = await request('/v1/workspaces', undefined, context);
    expect(response.status).toBe(200);
    const { workspaces } = (await response.json()) as { workspaces: Array<{ id: string }> };
    return workspaces[0]!.id;
  }

  return { close, request, workspace };
}

async function project(response: Response, status: number): Promise<Stage12AgentProject> {
  expect(response.status).toBe(status);
  return ((await response.json()) as Stage12AgentProjectResponse).project;
}

async function reason(response: Response, expected: string): Promise<void> {
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: { code: 'invalid_request', details: { reason: expected } },
  });
}

it('草稿与发布历史持久化，回退只改生效指针，版本编号继续递增', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage12-projects-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'projects.db');
  const original = await start(path);
  const workspaceId = await original.workspace();
  const created = await project(
    await original.request(collection, { workspaceId, name: '  差旅核对助手  ', ...baseConfig }),
    201,
  );
  expect(created).toMatchObject({
    name: '差旅核对助手',
    draft: baseConfig,
    revision: 1,
    activeVersion: null,
    versions: [],
    releases: [],
  });
  expect(created.id).toMatch(/^[\da-f-]{36}$/);
  expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt);
  const pathFor = (action: string) => `${collection}/${created.id}/${action}`;
  const first = await project(await original.request(pathFor('publish'), { revision: 1 }), 200);
  expect(first).toMatchObject({ activeVersion: 1, revision: 2 });
  const newConfig = { instructions: '核对后保存笔记', tools: ['calculator', 'save_note'] };
  await project(await original.request(pathFor('draft'), { revision: 2, ...newConfig }), 200);
  const second = await project(await original.request(pathFor('publish'), { revision: 3 }), 200);
  expect(second.activeVersion).toBe(2);
  expect(second.versions).toMatchObject([
    { version: 1, ...baseConfig },
    { version: 2, ...newConfig },
  ]);
  await original.close();

  const resumed = await start(path);
  const rollback = await project(
    await resumed.request(pathFor('rollback'), { revision: 4, version: 1 }),
    200,
  );
  expect(rollback).toMatchObject({ activeVersion: 1, revision: 5, draft: newConfig });
  expect(rollback.versions).toEqual(second.versions);
  expect(rollback.releases).toMatchObject([
    { action: 'publish', version: 1 },
    { action: 'publish', version: 2 },
    { action: 'rollback', version: 1 },
  ]);
  await reason(
    await resumed.request(pathFor('rollback'), { revision: 5, version: 1 }),
    'already_active',
  );
  expect((await resumed.request(pathFor('rollback'), { revision: 5, version: 99 })).status).toBe(
    404,
  );
  const third = await project(await resumed.request(pathFor('publish'), { revision: 5 }), 200);
  expect(third).toMatchObject({ activeVersion: 3, revision: 6 });
  expect(third.versions.map(({ version }) => version)).toEqual([1, 2, 3]);
});

it('工作区名称独立，租户与主体不能读写他人的项目，只读身份只能查看', async () => {
  const bff = await start();
  const workspaceId = await bff.workspace();
  const name = '差旅助手';
  const payload = { workspaceId, name, ...baseConfig };
  const created = await project(await bff.request(collection, payload), 201);
  await reason(
    await bff.request(collection, { ...payload, name: `  ${name}  ` }),
    'project_name_conflict',
  );
  const readOnly = { ...identity, scopes: ['runs:read'] };
  const list = `${collection}?workspaceId=${workspaceId}`;
  const loaded = await bff.request(list, undefined, readOnly);
  expect(loaded.status).toBe(200);
  const { versions, releases, ...summary } = created;
  expect({ versions, releases }).toEqual({ versions: [], releases: [] });
  expect((await loaded.json()) as Stage12AgentProjectListResponse).toEqual({
    projects: [{ ...summary, active: null }],
    canWrite: false,
  });
  const detail = `${list}&projectId=${created.id}`;
  expect(await project(await bff.request(detail, undefined, readOnly), 200)).toEqual(created);
  expect((await bff.request(collection, payload, readOnly)).status).toBe(403);
  expect(
    (await bff.request(`${collection}/${created.id}/publish`, { revision: 1 }, readOnly)).status,
  ).toBe(403);
  const personal = await bff.request('/v1/workspaces', { name: '差旅复核' });
  expect(personal.status).toBe(201);
  const area = (await personal.json()) as { workspace: { id: string } };
  const sameName = await project(
    await bff.request(collection, { ...payload, workspaceId: area.workspace.id }),
    201,
  );
  expect(sameName.id).not.toBe(created.id);
  expect((await bff.request(`${list}&projectId=${sameName.id}`)).status).toBe(404);
  expect((await bff.request(`${detail}&projectId=${created.id}`)).status).toBe(400);
  expect((await bff.request(`${detail}&extra=1`)).status).toBe(400);

  for (const outsider of [
    { ...identity, tenantId: 'tenant-b' },
    { ...identity, subjectId: 'user-b' },
  ]) {
    expect((await bff.request(list, undefined, outsider)).status).toBe(404);
    expect((await bff.request(detail, undefined, outsider)).status).toBe(404);
    expect((await bff.request(collection, payload, outsider)).status).toBe(404);
    expect(
      (await bff.request(`${collection}/${created.id}/publish`, { revision: 1 }, outsider)).status,
    ).toBe(404);
  }
});

it('拒绝未知或重复工具、额外字段、非法 Unicode 与版本号，允许空工具及 Unicode 上限', async () => {
  const bff = await start();
  const workspaceId = await bff.workspace();
  const input = { workspaceId, name: '差旅助手', ...baseConfig };
  for (const changes of [
    { name: '　' },
    { name: '🧳'.repeat(49) },
    { name: '\ud800' },
    { instructions: '🧳'.repeat(2001) },
    { instructions: '\ud800' },
    { tools: ['request_ticket'] },
    { tools: ['save_note', 'save_note'] },
    { tools: null },
    { version: 2 },
  ]) {
    expect(
      (await bff.request(collection, { ...input, ...changes })).status,
      JSON.stringify(changes),
    ).toBe(400);
  }
  const trimmed = { name: '🧳'.repeat(48), instructions: '🧳'.repeat(2000), tools: [] };
  const created = await project(
    await bff.request(collection, {
      workspaceId,
      name: ` ${trimmed.name} `,
      instructions: `  ${trimmed.instructions}  `,
      tools: trimmed.tools,
    }),
    201,
  );
  expect(created).toMatchObject({
    name: trimmed.name,
    draft: { instructions: trimmed.instructions, tools: [] },
  });
  expect(
    (await bff.request(`${collection}/${created.id}/rollback`, { revision: 1, version: 0 })).status,
  ).toBe(400);
  expect((await bff.request(`${collection}/${created.id}/publish`, { revision: 0 })).status).toBe(
    400,
  );
  expect(
    (await bff.request(`${collection}/${created.id}/publish`, { revision: 1, tools: [] })).status,
  ).toBe(400);
});

it('并发发布同一修订仅一次成功，旧修订和等价工具配置不会新增版本', async () => {
  const bff = await start();
  const workspaceId = await bff.workspace();
  const config = { instructions: '核对', tools: ['calculator', 'slow_task'] };
  const created = await project(
    await bff.request(collection, { workspaceId, name: '并发验证', ...config }),
    201,
  );
  const write = (action: string, body: unknown) =>
    bff.request(`${collection}/${created.id}/${action}`, body);
  const responses = await Promise.all([
    write('publish', { revision: 1 }),
    write('publish', { revision: 1 }),
  ]);
  const published = await project(
    responses.find(({ status }) => status === 200)!,
    200,
  );
  await reason(
    responses.find(({ status }) => status === 409)!,
    'revision_conflict',
  );
  expect(published).toMatchObject({ revision: 2, activeVersion: 1 });
  await reason(await write('draft', { revision: 1, ...config }), 'revision_conflict');
  await project(
    await write('draft', { ...config, revision: 2, tools: ['slow_task', 'calculator'] }),
    200,
  );
  await reason(await write('publish', { revision: 3 }), 'already_active');
  const result = await project(
    await bff.request(`${collection}?workspaceId=${workspaceId}&projectId=${created.id}`),
    200,
  );
  expect(result.versions).toHaveLength(1);
  expect(result.releases).toHaveLength(1);
  expect(result.revision).toBe(3);
});

it('发布事务失败时回滚版本与历史，快照可在运行事务内固定并按工作区查找', () => {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  try {
    db.exec(
      "CREATE TABLE workspaces (id TEXT PRIMARY KEY); INSERT INTO workspaces VALUES ('ops'), ('other')",
    );
    const store = new ProjectStore(db);
    const config = { instructions: '只核对金额', tools: [] };
    const { id } = store.create('ops', '差旅核对助手', config);
    expect(() => store.snapshot('ops', id)).toThrow(expect.objectContaining({ status: 409 }));
    db.exec(`CREATE TRIGGER block_activation BEFORE UPDATE ON agent_projects
             BEGIN SELECT RAISE(ABORT, '测试激活失败'); END;`);
    expect(() => store.publish('ops', id, 1)).toThrow('测试激活失败');
    expect(store.read('ops', id)).toMatchObject({
      activeVersion: null,
      versions: [],
      releases: [],
      revision: 1,
    });
    db.exec('DROP TRIGGER block_activation');
    store.publish('ops', id, 1);
    db.exec('BEGIN IMMEDIATE');
    const snapshot = store.snapshot('ops', id);
    db.exec('COMMIT');
    expect(() => store.snapshot('other', id)).toThrow(expect.objectContaining({ status: 404 }));
    store.saveDraft('ops', id, 2, { instructions: '修改草稿', tools: ['save_note'] });
    store.publish('ops', id, 3);
    expect(snapshot).toEqual({ projectId: id, projectName: '差旅核对助手', version: 1, ...config });
    expect(store.snapshot('ops', id)).toMatchObject({ version: 2, tools: ['save_note'] });
  } finally {
    db.close();
  }
});

it('版本再多，列表也只带生效版本，项目和版本数量有上限', async () => {
  const bff = await start();
  const workspaceId = await bff.workspace();
  const list = `${collection}?workspaceId=${workspaceId}`;
  const create = (name: string) => bff.request(collection, { workspaceId, name, ...baseConfig });
  let current = await project(await create('项目 1'), 201);
  const pathFor = (action: string) => `${collection}/${current.id}/${action}`;
  for (let version = 1; version <= MAX_PROJECT_VERSIONS; version++) {
    const instructions = String(version % 10).repeat(2000);
    const draft = { revision: current.revision, instructions, tools: [] };
    current = await project(await bff.request(pathFor('draft'), draft), 200);
    const publish = { revision: current.revision };
    current = await project(await bff.request(pathFor('publish'), publish), 200);
  }
  expect(current.versions).toHaveLength(MAX_PROJECT_VERSIONS);
  const text = await (await bff.request(list)).text();
  expect(text.length).toBeLessThan(6000);
  expect(JSON.parse(text)).toMatchObject({
    projects: [{ active: { version: MAX_PROJECT_VERSIONS, instructions: '0'.repeat(2000) } }],
  });

  const draft = { revision: current.revision, ...baseConfig };
  current = await project(await bff.request(pathFor('draft'), draft), 200);
  await reason(
    await bff.request(pathFor('publish'), { revision: current.revision }),
    'quota_exceeded',
  );
  const rollback = { revision: current.revision, version: 1 };
  current = await project(await bff.request(pathFor('rollback'), rollback), 200);
  expect(current.releases).toHaveLength(100);
  expect(current.releases.at(-1)).toMatchObject({ action: 'rollback', version: 1 });

  for (let index = 2; index <= MAX_WORKSPACE_PROJECTS; index++) {
    expect((await create(`项目 ${index}`)).status).toBe(201);
  }
  await reason(await create('项目 2'), 'project_name_conflict');
  await reason(await create('再来一个'), 'quota_exceeded');
});
