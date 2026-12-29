import assert from 'node:assert/strict';
import test from 'node:test';
import { OPENAPI_BASE, findSchema } from './schemas.mjs';
import { listJson, readJson } from './support.mjs';

const files = listJson('openapi/');
const documents = new Map(files.map((name) => [name, readJson(`openapi/${name}.json`)]));

/** 引擎的接口：路径 → 方法 */
const ENGINE = {
  '/v1/runs': 'post',
  '/v1/runs/{run_id}': 'get',
  '/v1/runs/{run_id}/events': 'get',
  '/v1/runs/{run_id}/blobs/{hash}': 'get',
  '/v1/runs/{run_id}/cancel': 'post',
  '/v1/runs/{run_id}/human/{node}': 'post',
  '/healthz': 'get',
};
/** 执行器协议：路径 → 请求、成功响应、会返回的错误状态码 */
const EXECUTOR = {
  '/v1/executor/claim': ['ClaimRequest', 'ClaimResponse', [400, 401]],
  '/v1/executor/tasks/{task_id}/heartbeat': [
    'HeartbeatRequest',
    'HeartbeatResponse',
    [400, 401, 404, 409, 410],
  ],
  '/v1/executor/tasks/{task_id}/complete': [
    'CompleteRequest',
    'AcceptedResponse',
    [400, 401, 404, 409, 413],
  ],
  '/v1/executor/tasks/{task_id}/fail': ['FailRequest', 'AcceptedResponse', [400, 401, 404, 409]],
};

test('引擎和工作台 API 各一份', () => {
  assert.ok(documents.has('engine'));
  assert.ok(documents.has('api'));
});

for (const [name, document] of documents) {
  test(`${name}：引用都解析得到，路径里的参数都声明了，编号不重复`, () => {
    assert.match(document.openapi, /^3\.1\./);
    for (const ref of refs(document)) {
      if (ref.startsWith('#/')) {
        const target = ref
          .slice(2)
          .split('/')
          .reduce((value, key) => value?.[key], document);
        assert.notEqual(target, undefined, ref);
      } else {
        assert.equal(typeof findSchema(new URL(ref, OPENAPI_BASE).href), 'function', ref);
      }
    }
    for (const schema of Object.keys(document.components.schemas)) {
      const uri = `${OPENAPI_BASE}${name}.json#/$defs/${schema}`;
      assert.equal(typeof findSchema(uri), 'function', uri);
    }
    const ids = [];
    for (const [path, methods] of Object.entries(document.paths)) {
      for (const operation of Object.values(methods)) {
        ids.push(operation.operationId);
        const declared = (operation.parameters ?? [])
          .filter((parameter) => parameter.in === 'path')
          .map((parameter) => parameter.name);
        assert.deepEqual(
          declared.sort(),
          [...path.matchAll(/\{(\w+)\}/g)].map(([, key]) => key).sort(),
        );
        const schemes = Object.keys(document.components.securitySchemes);
        for (const requirement of operation.security ?? document.security ?? []) {
          for (const scheme of Object.keys(requirement)) assert.ok(schemes.includes(scheme));
        }
      }
    }
    assert.equal(new Set(ids).size, ids.length);
  });
}

test('引擎的接口一个不多一个不少', () => {
  const actual = Object.entries(documents.get('engine').paths)
    .filter(([path]) => !path.startsWith('/v1/executor/'))
    .map(([path, methods]) => [path, ...Object.keys(methods)].join(' '));
  assert.deepEqual(
    actual,
    Object.entries(ENGINE).map((pair) => pair.join(' ')),
  );
});

for (const name of ['engine', 'api']) {
  test(`${name}：执行器协议直接引用 executor.schema.json`, () => {
    const { paths } = documents.get(name);
    const executorPaths = Object.keys(paths).filter((path) => path.startsWith('/v1/executor/'));
    assert.deepEqual(executorPaths, Object.keys(EXECUTOR));
    for (const [path, [request, response, errors]] of Object.entries(EXECUTOR)) {
      const { requestBody, responses } = paths[path].post;
      assert.deepEqual(schemaOf(requestBody), executor(request));
      assert.deepEqual(schemaOf(responses[200]), executor(response));
      for (const status of errors) {
        assert.deepEqual(
          schemaOf(responses[status]),
          executor('ErrorResponse'),
          `${path} ${status}`,
        );
      }
    }
  });
}

test('发起运行的请求收得下编译好的计划，必填的少一个都不行', () => {
  const { required } = documents.get('engine').components.schemas.CreateRunRequest;
  const plan = readJson('fixtures/plan/valid/hello-claim.json');
  const hash = `sha256:${'0'.repeat(64)}`;
  const validate = findSchema(`${OPENAPI_BASE}engine.json#/$defs/CreateRunRequest`);
  assert.equal(typeof validate, 'function');
  const request = {
    plan: { ...plan, hash },
    plan_hash: hash,
    subplans: [{ plan, plan_hash: hash }],
    definition_version: 1,
    inputs: { claimId: 'C-1001' },
    locked: [],
    parent: { run_id: 'run_p', node: 'batch[0]/check' },
    depth: 1,
    ancestry: [{ kind: 'workflow', name: 'outer' }],
    derived_from: { run_id: 'run_old', pinned: ['read'] },
    workspace_id: 'ws_demo',
  };
  assert.equal(validate(request), true, JSON.stringify(validate.errors));
  for (const key of required) {
    const { [key]: removed, ...rest } = request;
    assert.notEqual(removed, undefined);
    assert.equal(validate(rest), false, key);
  }
});

test('发起运行：workspace_id 必填，说明写明原样写进 run.started，不合规的计划和输入回 400', () => {
  const engine = documents.get('engine');
  const { required, properties } = engine.components.schemas.CreateRunRequest;
  assert.ok(required.includes('workspace_id'));
  assert.ok(!required.includes('traceparent'));
  for (const name of ['workspace_id', 'traceparent']) {
    assert.match(properties[name].description, /原样写进 run\.started/);
  }
  const { description } = engine.paths['/v1/runs'].post.responses[400];
  assert.match(description, /^invalid_request/);
  assert.match(description, /不认识的字段/);
  assert.match(description, /类型描述/);
});

function executor(definition) {
  return { $ref: `../schemas/executor.schema.json#/$defs/${definition}` };
}

function schemaOf({ content }) {
  return content['application/json'].schema;
}

function refs(value) {
  if (Array.isArray(value)) return value.flatMap(refs);
  if (value === null || typeof value !== 'object') return [];
  const own = typeof value.$ref === 'string' ? [value.$ref] : [];
  return [...own, ...Object.values(value).flatMap(refs)];
}
