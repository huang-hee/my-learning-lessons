import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STAGE12_AGENT_TOOLS } from '../src/index.ts';
import {
  openapi,
  requestMedia,
  resolveReference,
  responseMedia,
  validateJson,
} from './openapi-support.mjs';

const tenants = '/v1/tenants';
const workspaces = '/v1/workspaces';
const projects = '/v1/agent-projects';
const projectActions = `${projects}/{projectId}`;
const runs = '/v1/runs';

test('Bearer 请求声明可选租户头，Webhook 与 WebSocket 握手使用各自的授权', () => {
  assert.deepEqual(openapi.security, [{ bearerAuth: [] }]);
  for (const path of [
    '/v1/edge-context',
    '/v1/runs/preview',
    tenants,
    workspaces,
    projects,
    `${projectActions}/draft`,
    `${projectActions}/publish`,
    `${projectActions}/rollback`,
    runs,
    '/v1/tickets',
  ]) {
    const parameters = openapi.paths[path].parameters.map(resolveReference);
    const selection = parameters.find(({ name }) => name === 'X-Stage12-Tenant');
    assert.ok(selection, path);
    assert.equal(selection.in, 'header');
    assert.notEqual(selection.required, true);
    for (const id of ['g2-demo', 'g7-demo', 'a'.repeat(128)]) {
      assert.equal(validateJson(selection, id), null);
    }
    for (const id of ['', 'a'.repeat(129), 'a,b', 'a b', '晴川商旅', 'a\n']) {
      assert.ok(validateJson(selection, id), JSON.stringify(id));
    }
  }
  for (const path of ['/healthz', '/v1/ws', '/v1/webhooks/enterprise']) {
    const parameters = (openapi.paths[path].parameters ?? []).map(resolveReference);
    assert.ok(parameters.every(({ name }) => name !== 'X-Stage12-Tenant'));
  }
});

test('租户与工作区公开示例通过校验，工作区名称按 trim 后的 Unicode 码点数限制', () => {
  const listTenants = responseMedia(tenants, 'get', 200);
  const {
    tenants: [defaultTenant, additionalTenant],
    defaultTenantId,
  } = listTenants.example;
  assert.equal(defaultTenantId, defaultTenant.id);
  for (const media of [
    listTenants,
    responseMedia(workspaces, 'get', 200),
    requestMedia(workspaces, 'post'),
    responseMedia(workspaces, 'post', 201),
  ]) {
    assert.equal(validateJson(media, media.example), null);
  }
  assert.ok(validateJson(listTenants, { ...listTenants.example, tenants: [] }));
  assert.equal(validateJson(listTenants, { defaultTenantId, tenants: [additionalTenant] }), null);
  assert.ok(validateJson(listTenants, { tenants: [defaultTenant] }));
  assert.ok(
    validateJson(listTenants, {
      ...listTenants.example,
      tenants: [{ ...defaultTenant, scopes: [] }],
    }),
  );

  const create = requestMedia(workspaces, 'post');
  assert.equal(validateJson(create, { name: `\t${'🧳'.repeat(48)} ` }), null);
  for (const body of [
    { name: '🧳'.repeat(49) },
    { name: '\u00a0\t ' },
    { name: '\ud800' },
    { name: '华东报销', tenantId: 'elsewhere' },
    { name: '华东报销', ownerId: 'someone-else' },
  ]) {
    assert.ok(validateJson(create, body), JSON.stringify(body));
  }
  assert.ok(openapi.paths[workspaces].post.responses[409]);
});

test('新建工作区的名称拒绝控制字符、零宽字符和文字方向控制符，首尾空白不影响', () => {
  const create = requestMedia(workspaces, 'post');
  for (const name of ['差旅', '差旅 复核', '\n差旅 复核\r\n', '\ufeff差旅\u2028', 'Café 报销 🧾']) {
    assert.equal(validateJson(create, { name }), null, JSON.stringify(name));
  }
  for (const hidden of [
    '\0',
    '\t',
    '\n',
    '\u007f',
    '\u0085',
    '\u00ad',
    '\u061c',
    '\u200b',
    '\u200f',
    '\u2028',
    '\u202e',
    '\u2066',
    '\ufeff',
  ]) {
    const name = `差旅${hidden}复核`;
    assert.ok(validateJson(create, { name }), JSON.stringify(name));
  }
  // 这些字符不算空白，放在首尾也不会被去掉。
  for (const name of ['\0差旅', '差旅\u200b', '\u202e差旅']) {
    assert.ok(validateJson(create, { name }), JSON.stringify(name));
  }

  // 已有的工作区照原名返回。
  const list = responseMedia(workspaces, 'get', 200);
  const [workspace] = list.example.workspaces;
  assert.equal(validateJson(list, { workspaces: [{ ...workspace, name: '差旅\n复核' }] }), null);
});

test('项目写操作仅接受各自的字段，工具不重复并限于受支持的选择', () => {
  const responses = responseMedia(projects, 'get', 200);
  const { list, project } = responses.examples;
  const releasedProject = project.value.project;
  const created = responseMedia(projects, 'post', 201);
  assert.equal(validateJson(responses, list.value), null);
  assert.equal(validateJson(responses, project.value), null);
  // 列表只带生效版本，不能混入完整的版本历史。
  assert.ok(validateJson(responses, { projects: [releasedProject], canWrite: true }));
  assert.ok(
    validateJson(responses, {
      projects: [{ ...list.value.projects[0], versions: releasedProject.versions }],
      canWrite: true,
    }),
  );
  assert.equal(validateJson(responses, { projects: [], canWrite: false }), null);
  assert.equal(validateJson(created, created.example), null);
  assert.equal(created.example.project.revision, 1);
  assert.equal(created.example.project.activeVersion, null);
  for (const action of ['draft', 'publish', 'rollback']) {
    const path = `${projectActions}/${action}`;
    const media = requestMedia(path, 'post');
    assert.equal(validateJson(media, media.example), null);
    assert.ok(validateJson(media, { ...media.example, revision: 0 }));
    assert.ok(validateJson(media, { ...media.example, revision: Number.MAX_SAFE_INTEGER + 1 }));
    assert.ok(validateJson(media, { ...media.example, snapshot: releasedProject }));
    const rollback = action === 'rollback';
    const body = { project: releasedProject };
    assert.equal(validateJson(responseMedia(path, 'post', 200), body), null);
    assert.ok(validateJson(media, { ...media.example, version: rollback ? 0 : 1 }));
    for (const status of [400, 401, 403, 404, 409]) {
      assert.ok(openapi.paths[path].post.responses[status]);
    }
    assert.equal(openapi.paths[path].post.parameters, undefined);
  }

  for (const media of [
    requestMedia(projects, 'post'),
    requestMedia(`${projectActions}/draft`, 'post'),
  ]) {
    assert.equal(validateJson(media, { ...media.example, tools: STAGE12_AGENT_TOOLS }), null);
    assert.equal(
      validateJson(media, {
        ...media.example,
        instructions: ` ${'🧳'.repeat(2000)}\n`,
        tools: [],
      }),
      null,
    );
    for (const patch of [
      { instructions: ' \t\n ' },
      { instructions: '🧳'.repeat(2001) },
      { instructions: '\ud800内容' },
      { tools: ['save_note', 'save_note'] },
      { tools: ['request_ticket'] },
      { tools: null },
    ]) {
      assert.ok(validateJson(media, { ...media.example, ...patch }), JSON.stringify(patch));
    }
  }
});

test('普通创建运行仅接受项目 ID，返回快照，旧运行与知识计划兼容', () => {
  const create = requestMedia(runs, 'post');
  const { project, text, knowledge } = create.examples;
  for (const { value } of [project, text, knowledge]) {
    assert.equal(validateJson(create, value), null);
  }
  const read = responseMedia(`${runs}/{runId}`, 'get', 200);
  const list = responseMedia(runs, 'get', 200);
  const { example } = responseMedia(runs, 'post', 201);
  const { agentSnapshot, ...legacyRun } = example.run;
  for (const field of [
    'agentSnapshot',
    'agent_snapshot',
    'snapshot',
    'version',
    'instructions',
    'tools',
  ]) {
    assert.ok(validateJson(create, { ...project.value, [field]: agentSnapshot }), field);
  }
  assert.ok(validateJson(create, { ...knowledge.value, projectId: agentSnapshot.projectId }));
  assert.equal(validateJson(read, { run: legacyRun }), null);
  assert.equal(validateJson(read, example), null);
  assert.equal(validateJson(list, { runs: [legacyRun, example.run] }), null);
  assert.equal(
    validateJson(read, { run: { ...legacyRun, agentSnapshot: { ...agentSnapshot, tools: [] } } }),
    null,
  );
  for (const patch of [
    { projectId: 'not-a-uuid' },
    { projectName: ' 差旅核对助手' },
    { instructions: '核算后返回。\n' },
    { version: 0 },
    { tools: ['calculator', 'calculator'] },
    { tools: ['request_ticket'] },
    { override: true },
  ]) {
    assert.ok(
      validateJson(read, { run: { ...legacyRun, agentSnapshot: { ...agentSnapshot, ...patch } } }),
      JSON.stringify(patch),
    );
  }
  const { plan } = responseMedia('/v1/knowledge/plans', 'post', 200).example;
  assert.equal(validateJson(read, { run: { ...legacyRun, knowledgePlan: plan } }), null);
  assert.ok(validateJson(read, { run: { ...example.run, knowledgePlan: plan } }));
});
