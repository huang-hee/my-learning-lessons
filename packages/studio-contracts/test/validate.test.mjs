import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import {
  MAX_EVENT_DATA_BYTES,
  validateAgent,
  validateBinding,
  validateBindings,
  validateCompileResponse,
  validateCondition,
  validateDiagnostic,
  validateExecutorMessage,
  validateGuardCondition,
  validatePlan,
  validatePluginHostRequest,
  validatePluginManifest,
  validatePluginResult,
  validateRule,
  validateRunEvent,
  validateWorkflow,
} from '../src/index.ts';
import { findSchema } from './schemas.mjs';
import { readAsset, readJson } from './support.mjs';

const SCHEMAS = 'https://my-learning-lessons.local/studio-contracts/schemas/';

const pointers = (issues) => issues.map(({ pointer }) => pointer).sort();
const accepts = (validate, value) => assert.deepEqual(validate(value), [], JSON.stringify(value));
const rejects = (validate, value) =>
  assert.notDeepEqual(validate(value), [], JSON.stringify(value));

test('每份 Schema 和里面的每个定义都能编译', () => {
  const names = readdirSync(new URL('../schemas/', import.meta.url)).filter((name) =>
    name.endsWith('.schema.json'),
  );
  assert.equal(names.length, 11);
  for (const name of names) {
    const schema = readJson(`schemas/${name}`);
    assert.ok(schema.$id.endsWith(`/schemas/${name}`));
    assert.equal(typeof findSchema(schema.$id), 'function');
    for (const definition of Object.keys(schema.$defs ?? {})) {
      const uri = `${schema.$id}#/$defs/${definition}`;
      assert.equal(typeof findSchema(uri), 'function', uri);
    }
  }
});

const workflow = () => readAsset('fixtures/workflow/valid/hello-claim.json');

test('定义：多余的字段、null、字面值里的小数、容器里面的问题都指到位置', () => {
  const value = workflow();
  value.owner = 'demo';
  value.title = null;
  value.nodes[0].params.rate = 1.5;
  value.nodes[1].inputs.text = { ref: 'nodes.read.output', template: 'x' };
  value.nodes[1].body = { nodes: [{ id: 'x', type: 'tool', typeVersion: 1 }], edges: [] };
  value.edges[0].to = 'Summary';
  assert.deepEqual(pointers(validateWorkflow(value)), [
    '/edges/0/to',
    '/nodes/0/params/rate',
    '/nodes/1/body',
    '/nodes/1/body/nodes/0/type',
    '/nodes/1/inputs/text',
    '/owner',
    '/title',
  ]);
});

test('定义：maxBackoffMs 不小于 backoffMs，没写的按默认值算', () => {
  const withRetry = (retry) => {
    const value = workflow();
    value.nodes[0].policy = { retry };
    return pointers(validateWorkflow(value));
  };
  assert.deepEqual(withRetry({ backoffMs: 500, maxBackoffMs: 500 }), []);
  assert.deepEqual(withRetry({ maxBackoffMs: 499 }), ['/nodes/0/policy/retry/maxBackoffMs']);
  assert.deepEqual(withRetry({ backoffMs: 60001 }), ['/nodes/0/policy/retry']);
  assert.deepEqual(withRetry({ max: 11 }), ['/nodes/0/policy/retry/max']);
});

test('定义：一层最多 500 个节点，连同容器内部最多 2000 个', () => {
  const wait = (id) => ({ id, type: 'core/wait', typeVersion: 1, params: { ms: 1 } });
  const layer = (count, prefix = 'n') =>
    Array.from({ length: count }, (_, i) => wait(`${prefix}${i}`));
  const batch = (id, count) => ({
    id,
    type: 'core/foreach',
    typeVersion: 1,
    body: { nodes: layer(count), edges: [], output: {} },
  });
  const value = { ...workflow(), edges: [] };
  assert.deepEqual(validateWorkflow({ ...value, nodes: layer(500) }), []);
  assert.deepEqual(pointers(validateWorkflow({ ...value, nodes: layer(501) })), ['/nodes']);
  assert.deepEqual(pointers(validateWorkflow({ ...value, nodes: [] })), ['/nodes']);
  const full = [batch('a', 500), batch('b', 500), batch('c', 500)];
  assert.deepEqual(validateWorkflow({ ...value, nodes: [...full, ...layer(497)] }), []);
  assert.deepEqual(pointers(validateWorkflow({ ...value, nodes: [...full, ...layer(498)] })), [
    '/nodes',
  ]);
});

test('绑定：恰好一个键，default 只跟着 ref，引用路径合规', () => {
  accepts(validateBinding, { value: null });
  accepts(validateBinding, { ref: 'nodes.read.output.items.0.id', default: null });
  accepts(validateBinding, { template: '' });
  for (const ref of ['inputs', 'item', 'index', 'vars.count', 'nodes.x.error.code']) {
    accepts(validateBinding, { ref });
  }
  for (const value of [
    {},
    { value: 1, ref: 'inputs.a' },
    { value: 1, default: 2 },
    { value: 1.5 },
    { value: { deep: [2 ** 53] } },
    'inputs.a',
  ]) {
    rejects(validateBinding, value);
  }
  for (const ref of [
    '',
    'nodes.read',
    'nodes.read.input',
    'vars',
    'args.x',
    'inputs..a',
    'inputs.01',
    'inputs.a-b',
    'other.x',
  ]) {
    rejects(validateBinding, { ref });
  }
});

test('条件：结构、运算符、层数，流程和守卫能引用的来源不同', () => {
  const compare = (ref) => ({ left: { ref }, op: 'eq', right: { value: 1 } });
  accepts(validateCondition, { all: [compare('inputs.a'), { not: compare('vars.b') }] });
  accepts(validateGuardCondition, { any: [compare('args.a')] });
  rejects(validateCondition, { any: [compare('args.a')] });
  rejects(validateGuardCondition, { all: [{ not: compare('inputs.a') }] });

  const nest = (depth) => (depth === 1 ? compare('inputs.a') : { not: nest(depth - 1) });
  accepts(validateCondition, nest(8));
  rejects(validateCondition, nest(9));

  const left = { ref: 'inputs.a' };
  accepts(validateCondition, { left, op: 'exists' });
  for (const value of [
    {},
    { left, op: 'eq' },
    { left, op: 'like', right: { value: 1 } },
    { left, op: 'exists', right: { value: 1 } },
    { left: { ref: 'inputs.a', default: 1 }, op: 'empty' },
    { left: { value: 1 }, op: 'exists' },
    { all: [] },
    { all: Array.from({ length: 17 }, () => compare('inputs.a')) },
    { all: [compare('inputs.a')], any: [compare('inputs.a')] },
    { ...compare('inputs.a'), not: compare('inputs.a') },
  ]) {
    rejects(validateCondition, value);
  }
});

test('模板：占位去掉两端空格后是引用路径，不合规时指到绑定', () => {
  const template = (text) => ({ template: text });
  const texts = [
    '{{inputs.a}}',
    '{{  inputs.a  }}{{ item }}',
    '合计 }} {x} {{ index }}',
    '没有占位',
  ];
  for (const text of texts) accepts(validateBinding, template(text));
  const invalid = [
    '单号 {{ inputs.a',
    '{{ inputs.a }',
    '{{}}',
    '{{ claim id }}',
    '{{ nodes.read.output.items.01 }}',
    '{{\tinputs.a }}',
    '{{{ inputs.a }}}',
    '{{ inputs.a }} {{ inputs.b',
    '{{ args.a }}',
  ];
  for (const text of invalid) {
    assert.deepEqual(pointers(validateBinding(template(text))), [''], text);
  }
  assert.deepEqual(
    pointers(validateBindings({ ok: template('{{ item }}'), bad: template('{{') })),
    ['/bad'],
  );

  const compare = (text) => ({ left: { value: 1 }, op: 'eq', right: template(text) });
  const nested = { all: [compare('{{ inputs.a }}'), { any: [{ not: compare('{{ x }}') }] }] };
  assert.deepEqual(pointers(validateCondition(nested)), ['/all/1/any/0/not/right']);
  accepts(validateGuardCondition, compare('{{ args.a }}'));
  assert.deepEqual(pointers(validateGuardCondition(compare('{{ inputs.a }}'))), ['/right']);
});

test('模板：定义、计划、编译响应里 inputs、outputs、body.output 都查，字面值里的不查', () => {
  const bad = { template: '{{ nodes.read }}' };
  const definition = workflow();
  definition.outputs = { summary: bad };
  definition.nodes[0].inputs = { claimId: { value: { template: '{{' } }, text: bad };
  definition.nodes[1] = {
    id: 'batch',
    type: 'core/foreach',
    typeVersion: 1,
    body: {
      nodes: [{ id: 'x', type: 'core/compose', typeVersion: 1, inputs: { text: bad } }],
      edges: [],
      output: { text: bad },
    },
  };
  assert.deepEqual(pointers(validateWorkflow(definition)), [
    '/nodes/0/inputs/text',
    '/nodes/1/body/nodes/0/inputs/text',
    '/nodes/1/body/output/text',
    '/outputs/summary',
  ]);
  const plan = readJson('fixtures/plan/valid/hello-claim.json');
  plan.nodes[1].inputs.text = bad;
  plan.outputs.summary = bad;
  assert.deepEqual(pointers(validatePlan(plan)), ['/nodes/1/inputs/text', '/outputs/summary']);
  plan.nodes[0].policy.retry = { max: 2, backoffMs: 500, factor: 2, maxBackoffMs: 499 };
  const response = { ok: true, plan, outputsType: { type: 'object' }, diagnostics: [] };
  const found = ['/nodes/0/policy/retry/maxBackoffMs', '/nodes/1/inputs/text', '/outputs/summary'];
  assert.deepEqual(pointers(validatePlan(plan)), found);
  assert.deepEqual(
    pointers(validateCompileResponse(response)),
    found.map((pointer) => `/plan${pointer}`),
  );
});

test('诊断：警告只有两种，级别不能写反', () => {
  const base = { message: '说明', pointer: '/nodes/0' };
  accepts(validateDiagnostic, { ...base, code: 'cycle', severity: 'error', related: ['a', 'b'] });
  accepts(validateDiagnostic, { ...base, code: 'policy_ignored', severity: 'warning' });
  rejects(validateDiagnostic, { ...base, code: 'policy_ignored', severity: 'error' });
  rejects(validateDiagnostic, { ...base, code: 'cycle', severity: 'warning' });
  rejects(validateDiagnostic, { ...base, code: 'other', severity: 'error' });
  rejects(validateDiagnostic, { ...base, code: 'cycle', severity: 'error', pointer: 'nodes/0' });
});

const event = (type, data) => ({
  seq: 1,
  run_id: 'run_t',
  type,
  at: '2026-01-05T08:00:00.000Z',
  data,
});

test('事件：信封、时间写法、两种写法二选一、重试的字段', () => {
  const done = { node: 'read', attempt: 1, port: 'ok', output: { rate: 1.5, note: null } };
  accepts(validateRunEvent, event('node.completed', done));
  const noOutput = { node: 'read', attempt: 1, port: 'ok' };
  const ref = `blob:sha256:${'0'.repeat(64)}`;
  accepts(validateRunEvent, event('node.completed', { ...noOutput, output_ref: ref }));
  rejects(validateRunEvent, event('node.completed', noOutput));
  rejects(validateRunEvent, event('node.completed', { ...done, output_ref: ref }));
  rejects(validateRunEvent, event('node.completed', { ...done, extra: 1 }));
  rejects(validateRunEvent, event('node.completed', { ...done, output: [1] }));
  for (const at of [
    '2026-01-05T08:00:00Z',
    '2026-01-05T08:00:00.1Z',
    '2026-01-05T08:00:00.000+00:00',
    '2026-02-30T08:00:00.000Z',
  ]) {
    assert.deepEqual(
      pointers(validateRunEvent({ ...event('run.cancelled', {}), at })),
      ['/at'],
      at,
    );
  }

  const failed = { node: 'a', attempt: 1, error: { code: 'x', message: '', retryable: true } };
  const retry_at = '2026-01-05T08:00:01.000Z';
  accepts(validateRunEvent, event('node.failed', { ...failed, will_retry: true, retry_at }));
  accepts(validateRunEvent, event('node.failed', { ...failed, will_retry: false, port: 'error' }));
  rejects(validateRunEvent, event('node.failed', { ...failed, will_retry: true }));
  rejects(validateRunEvent, event('node.failed', { ...failed, will_retry: false, retry_at }));
  rejects(
    validateRunEvent,
    event('node.failed', { ...failed, will_retry: true, retry_at, port: 'error' }),
  );
});

test('事件：智能体运行的几种也认', () => {
  accepts(validateRunEvent, event('message.delta', { message_id: 'msg_1', delta: '你' }));
  accepts(validateRunEvent, event('run.completed', { output: '好了' }));
  accepts(
    validateRunEvent,
    event('guard.decided', { call_id: 'call_1', tool: 'builtin/read_claim', effect: 'allow' }),
  );
  accepts(
    validateRunEvent,
    event('run.started', {
      kind: 'agent',
      event_schema: 1,
      agent: { name: 'reviewer', version: 1, hash: `sha256:${'0'.repeat(64)}` },
      locked: [
        { kind: 'plugin', name: 'fx-rate', version: '1.2.0', hash: `sha256:${'0'.repeat(64)}` },
      ],
      depth: 0,
    }),
  );
});

test('事件：工作流的 run.started 可以带工作区和 traceparent，智能体的不带；候选没有版本号', () => {
  const hash = `sha256:${'0'.repeat(64)}`;
  const base = { event_schema: 1, locked: [], depth: 0 };
  const flow = { ...base, kind: 'workflow', definition: { name: 'demo', hash }, inputs: {} };
  const agent = { ...base, kind: 'agent', agent: { name: 'reviewer', version: 1, hash } };
  const traceparent = `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`;
  const started = (data) => validateRunEvent(event('run.started', data));
  assert.deepEqual(started(flow), []);
  assert.deepEqual(started({ ...flow, workspace_id: 'ws_demo', traceparent }), []);
  assert.deepEqual(pointers(started({ ...flow, workspace_id: '', traceparent: '00-1' })), [
    '/data/traceparent',
    '/data/workspace_id',
  ]);
  assert.deepEqual(started(agent), []);
  const candidate = { ...agent, agent: { name: 'reviewer', hash } };
  assert.deepEqual(started(candidate), []);
  for (const version of [0, null, '1']) {
    const wrong = { ...agent, agent: { ...agent.agent, version } };
    assert.deepEqual(pointers(started(wrong)), ['/data/agent/version']);
  }
  assert.deepEqual(pointers(started({ ...agent, workspace_id: 'ws_demo', traceparent })), [
    '/data/traceparent',
    '/data/workspace_id',
  ]);
});

test('事件：上下文的一段，没进请求的三种标记至多带一个', () => {
  const segment = { kind: 'rule', source: 'be-brief', chars: 88 };
  const assembled = (extra) =>
    pointers(
      validateRunEvent(
        event('context.assembled', {
          step: 1,
          budget_chars: 100,
          segments: [{ ...segment, ...extra }],
        }),
      ),
    ).map((pointer) => pointer.replace('/data/segments/0/', ''));
  for (const extra of [
    {},
    { kind: 'later_kind', scope: 'global', pinned: true },
    { trimmed: true },
    { overridden_by: 'agent' },
    { inactive: 'later_reason' },
  ]) {
    assert.deepEqual(assembled(extra), [], JSON.stringify(extra));
  }
  assert.deepEqual(assembled({ kind: 'Rule' }), ['kind']);
  assert.deepEqual(assembled({ scope: 'user' }), ['scope']);
  assert.deepEqual(assembled({ pinned: false }), ['pinned']);
  assert.deepEqual(assembled({ overridden_by: 'global' }), ['overridden_by']);
  assert.deepEqual(assembled({ inactive: 'Not Mentioned' }), ['inactive']);
  assert.deepEqual(assembled({ trimmed: true, overridden_by: 'agent' }), ['overridden_by']);
  assert.deepEqual(assembled({ trimmed: true, inactive: 'not_mentioned' }), ['inactive']);
  assert.deepEqual(assembled({ overridden_by: 'agent', inactive: 'not_mentioned' }), ['inactive']);
});

test('事件：data 按 UTF-8 字节数限制在 32 KiB', () => {
  const sized = (bytes) => {
    const empty = JSON.stringify({ message_id: 'msg_1', delta: '' }).length;
    return event('message.delta', { message_id: 'msg_1', delta: 'a'.repeat(bytes - empty) });
  };
  accepts(validateRunEvent, sized(MAX_EVENT_DATA_BYTES));
  assert.deepEqual(pointers(validateRunEvent(sized(MAX_EVENT_DATA_BYTES + 1))), ['/data']);
  rejects(
    validateRunEvent,
    event('message.delta', { message_id: 'msg_1', delta: '上'.repeat(11000) }),
  );
});

test('事件：data 套得太深时报到 /data，不抛异常', () => {
  const nested = (depth) => {
    const output = JSON.parse(`{"items":${'['.repeat(depth)}${']'.repeat(depth)}}`);
    return event('node.completed', { node: 'a', attempt: 1, port: 'ok', output });
  };
  accepts(validateRunEvent, nested(1000));
  // 文本约 16 KB，没到大小的上限
  assert.deepEqual(validateRunEvent(nested(8000)), [
    { pointer: '/data', message: 'data 嵌套太深，写不成 JSON' },
  ]);
});

test('自由值里超出双精度范围的数都指到位置，套得多深都行', () => {
  const value = JSON.parse('{ "a/b": [1.5, 1e400], "c": { "d": -1e400 }, "e": 1e308, "f": null }');
  const found = ['/a~1b/1', '/c/d'];
  const under = (prefix) => found.map((pointer) => `${prefix}${pointer}`);
  assert.deepEqual(
    pointers(
      validateRunEvent(
        event('node.completed', { node: 'a', attempt: 1, port: 'ok', output: value }),
      ),
    ),
    under('/data/output'),
  );
  const complete = { executor_id: 'exe_a1', generation: 1, port: 'ok', output: value };
  assert.deepEqual(
    pointers(validateExecutorMessage('CompleteRequest', complete)),
    under('/output'),
  );
  assert.deepEqual(pointers(validatePluginResult({ ok: true, output: value })), under('/output'));

  const depth = 100_000;
  const deep = JSON.parse(`${'['.repeat(depth)}1${']'.repeat(depth)}`);
  assert.deepEqual(
    validateExecutorMessage('CompleteRequest', { ...complete, output: { deep } }),
    [],
  );
});

test('执行器协议：要取消时必须写原因，错误码只能是列出的', () => {
  const lease_expires_at = '2026-01-05T08:10:24.500Z';
  const heartbeat = (value) => validateExecutorMessage('HeartbeatResponse', value);
  accepts(heartbeat, { lease_expires_at, cancel: false });
  accepts(heartbeat, { lease_expires_at, cancel: true, cancel_reason: 'run_failed' });
  rejects(heartbeat, { lease_expires_at, cancel: true });
  rejects(heartbeat, { lease_expires_at, cancel: false, cancel_reason: 'run_failed' });
  const claim = (kinds) =>
    validateExecutorMessage('ClaimRequest', {
      executor_id: 'exe_1',
      kinds,
      max_tasks: 1,
      wait_ms: 0,
    });
  accepts(claim, ['builtin/*', 'core/agent', 'mcp/files/read.file']);
  for (const kind of ['*', 'builtin', 'wasm/*/x', '/x']) rejects(claim, [kind]);
  const error = (code) => ({ error: { code, message: '说明' } });
  accepts((value) => validateExecutorMessage('ErrorResponse', value), error('task_finished'));
  rejects((value) => validateExecutorMessage('ErrorResponse', value), error('oops'));
});

test('插件清单：limits 的范围和默认值', () => {
  const { properties } = readJson('schemas/plugin-manifest.schema.json').$defs.Limits;
  const range = ({ minimum, maximum, default: value }) => [minimum, maximum, value];
  assert.deepEqual(range(properties.fuel), [20_000_000, 1_000_000_000, 1_000_000_000]);
  assert.deepEqual(range(properties.timeoutMs), [100, 5000, 5000]);
  assert.deepEqual(range(properties.memoryMb), [8, 64, 64]);
});

test('插件清单：名字、包内路径、权限、依赖的写法', () => {
  const manifest = (extra = {}, tool = {}) => ({
    manifestVersion: 1,
    name: 'fx-rate',
    version: '1.2.0',
    title: '汇率',
    engine: { abi: 1 },
    contributes: {
      tools: [
        {
          name: 'convert',
          title: '换算',
          description: '',
          wasm: 'bin/convert.wasm',
          input: { type: 'object' },
          effects: 'read',
          ...tool,
        },
      ],
    },
    permissions: { network: [], secrets: [], storage: 'none' },
    ...extra,
  });
  accepts(validatePluginManifest, manifest({ dependencies: { base: '^1.2.0', other: '1.0.0' } }));
  for (const wasm of ['a..b/..c', '...', '.a/b.', '~/a b', '%2e%2e/汇率', 'a\u0085']) {
    accepts(validatePluginManifest, manifest({}, { wasm, limits: { memoryMb: 8 } }));
  }
  for (const wasm of [
    '/a.wasm',
    '../a.wasm',
    'a/../b.wasm',
    'a/..',
    '..',
    '',
    'a\n/../b',
    'a\u2028/..',
    '.',
    './a',
    'a/./b',
    'a/.',
    'a//b',
    'a/',
    '/',
    'a\\b',
    '..\\a',
    'C:/a',
    'a:b',
    ...['\0', '\t', '\n', '\r', '\u001f', '\u007f', '\u2028', '\u2029'].flatMap((char) => [
      `a${char}b`,
      `${char}/a`,
      `a/b${char}`,
    ]),
  ]) {
    rejects(validatePluginManifest, manifest({}, { wasm }));
  }
  rejects(validatePluginManifest, manifest({}, { limits: { timeoutMs: 5001 } }));
  for (const extra of [
    { name: 'wasm' },
    { version: '1.2' },
    { dependencies: { base: '~1.2.0' } },
    { permissions: { network: [], secrets: [], storage: 'none', clipboard: true } },
    { contributes: { mcpServers: [{ name: 'files', transport: 'stdio' }] } },
  ]) {
    rejects(validatePluginManifest, manifest(extra));
  }
});

test('插件的标准输出和宿主请求', () => {
  accepts(validatePluginResult, { ok: true, output: { rate: 0.14 } });
  accepts(validatePluginResult, { ok: false, error: { code: 'no_rate', message: '没有这个币种' } });
  rejects(validatePluginResult, { ok: true });
  rejects(validatePluginResult, { ok: false, output: {}, error: { code: 'x', message: '' } });
  accepts(validatePluginHostRequest, {
    op: 'fetch',
    url: 'https://api.example.com',
    secret: { name: 'k', header: 'x-key' },
  });
  accepts(validatePluginHostRequest, { op: 'kv_put', key: 'a', value: '{"n":1.0}' });
  for (const value of [null, 1, { n: 1 }]) {
    rejects(validatePluginHostRequest, { op: 'kv_put', key: 'a', value });
  }
  rejects(validatePluginHostRequest, { op: 'kv_get', key: 'a', value: 1 });
  rejects(validatePluginHostRequest, { op: 'exec' });
});

test('插件用 read 读到的三种响应', () => {
  const response = (name) =>
    findSchema(new URL(`plugin-abi.schema.json#/$defs/${name}`, SCHEMAS).href);
  const cases = {
    FetchResponse: [[{ status: 503, body: '' }], [{ status: 200 }, { status: 200, body: {} }, {}]],
    KvGetResponse: [
      [{ found: true, value: '' }, { found: false }],
      [{ found: true }, { found: false, value: '' }, { found: true, value: 1 }, {}],
    ],
    KvPutResponse: [[{}], [{ ok: true }]],
  };
  for (const [name, [valid, invalid]] of Object.entries(cases)) {
    for (const value of valid) assert.equal(response(name)(value), true, JSON.stringify(value));
    for (const value of invalid) assert.equal(response(name)(value), false, JSON.stringify(value));
  }
});

test('规则：两类各自的字段，只有 global 能上锁', () => {
  const base = { ruleVersion: 1, name: 'no-refund', title: '退款要确认', scope: 'global' };
  const guard = {
    ...base,
    kind: 'guard',
    match: {
      tools: ['mcp/*'],
      when: { left: { ref: 'args.amountCents' }, op: 'gt', right: { value: 1 } },
    },
    effect: 'confirm',
  };
  const instruction = {
    ...base,
    kind: 'instruction',
    activation: { mode: 'always' },
    text: '说中文',
  };
  accepts(validateRule, { ...guard, locked: true });
  accepts(validateRule, {
    ...instruction,
    activation: { mode: 'tool', tools: ['builtin/read_claim'] },
  });
  assert.deepEqual(pointers(validateRule({ ...guard, text: 'x' })), ['/text']);
  assert.deepEqual(pointers(validateRule({ ...instruction, effect: 'deny' })), ['/effect']);
  assert.deepEqual(pointers(validateRule({ ...guard, locked: true, scope: 'agent' })), ['/scope']);
  rejects(validateRule, { ...instruction, activation: { mode: 'tool' } });
  rejects(validateRule, { ...instruction, activation: { mode: 'manual', tools: ['mcp/*'] } });
  rejects(validateRule, { ...base, kind: 'other' });
  const when = { not: { left: { template: '{{ inputs.a }}' }, op: 'eq', right: { value: '' } } };
  const matched = { ...guard, match: { tools: ['mcp/*'], when } };
  assert.deepEqual(pointers(validateRule(matched)), ['/match/when/not/left']);
});

test('智能体定义：工具引用的六种写法', () => {
  const agent = (tools) => ({
    agentVersion: 1,
    name: 'reviewer',
    title: '审核',
    instructions: '看单子',
    tools,
  });
  accepts(validateAgent, agent([]));
  accepts(
    validateAgent,
    agent([
      'builtin/read_claim',
      'local/open_file',
      'wasm/fx-rate/convert',
      'mcp/files/read.File-1',
      'workflow/hello-claim',
      'agent/helper',
    ]),
  );
  for (const tool of ['read_claim', 'builtin/*', 'wasm/convert', 'workflow/', 'core/agent'])
    rejects(validateAgent, agent([tool]));
});
