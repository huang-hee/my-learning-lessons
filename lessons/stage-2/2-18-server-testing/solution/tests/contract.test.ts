// 契约测试：拿真实的响应去对 spec/ 里的规格。状态码要是规格里写了的，响应体要符合对应的 JSON Schema。
// region spec
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { LightMyRequestResponse } from 'fastify';
import { expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createMemoryStore } from '../src/memory-store.ts';

const specDir = new URL('../spec/', import.meta.url);
const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, specDir), 'utf8'));

/** 规格里用到的部分：每个路径、每个方法、每个状态码对应的响应体 Schema */
interface OpenApi {
  paths: Record<
    string,
    Record<
      string,
      { responses: Record<string, { content: Record<string, { schema: { $ref: string } }> }> }
    >
  >;
}
const openapi = readJson('openapi.json') as OpenApi;

// 把 spec/schemas 下的 Schema 全部交给 ajv；它们之间用 $ref 互相引用
const ajv = new Ajv2020({ allErrors: true });
// ajv 默认不认识 format: date-time，按规格的写法补上：UTC 时间，结尾是 Z
ajv.addFormat('date-time', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/);
for (const file of readdirSync(new URL('schemas/', specDir))) {
  ajv.addSchema(readJson(`schemas/${file}`) as object);
}
// endregion spec

// region matches-spec
/** 响应的状态码必须是规格里为这个接口写了的；响应体必须符合那个状态码对应的 Schema */
function expectMatchesSpec(method: string, path: string, response: LightMyRequestResponse) {
  const operation = openapi.paths[path]?.[method];
  if (operation === undefined) throw new Error(`规格里没有 ${method.toUpperCase()} ${path}`);
  const where = `${method.toUpperCase()} ${path} 返回 ${response.statusCode}`;
  const documented = operation.responses[String(response.statusCode)];
  expect(documented, `${where}：规格里没有这个状态码`).toBeDefined();

  const ref = documented!.content['application/json']!.schema.$ref;
  const validate = ajv.getSchema(ref)!;
  const body: unknown = response.json();
  expect(validate(body), `${where}：响应体不符合 ${ref}：${ajv.errorsText(validate.errors)}`).toBe(
    true,
  );
}
// endregion matches-spec

// region setup
/** 契约测的是接口的形状，存储用内存版就够了。两个用户 alice、bob，密钥是名字加 -key */
function setup(options: { messageQuota?: number } = {}) {
  const app = buildApp({
    store: createMemoryStore(),
    apiKeys: new Map([
      ['alice-key', 'alice'],
      ['bob-key', 'bob'],
    ]),
    ...options,
  });
  /** as 是以谁的身份发请求，传 null 表示不带密钥 */
  const call = (
    method: 'GET' | 'POST',
    url: string,
    {
      as = 'alice',
      payload,
      headers = {},
    }: { as?: string | null; payload?: object; headers?: Record<string, string> } = {},
  ) =>
    app.inject({
      method,
      url,
      headers: as === null ? headers : { authorization: `Bearer ${as}-key`, ...headers },
      ...(payload === undefined ? {} : { payload }),
    });
  const newSession = async () =>
    (await call('POST', '/api/sessions', { payload: { title: '契约' } })).json<{
      session: { id: string };
    }>().session.id;
  return { call, newSession };
}
// endregion setup

// region sessions
test('新建、读取、列出会话：状态码和响应体都符合规格', async () => {
  const { call } = setup();
  const created = await call('POST', '/api/sessions', { payload: { title: '契约' } });
  expectMatchesSpec('post', '/api/sessions', created);
  expect(created.statusCode).toBe(201);

  const { id } = created.json<{ session: { id: string } }>().session;
  expectMatchesSpec('get', '/api/sessions/{id}', await call('GET', `/api/sessions/${id}`));
  expectMatchesSpec('get', '/api/sessions', await call('GET', '/api/sessions?limit=1'));
});
// endregion sessions

// region messages
test('写消息、重发、列出消息：状态码和响应体都符合规格', async () => {
  const { call, newSession } = setup();
  const url = `/api/sessions/${await newSession()}/messages`;
  const send = () =>
    call('POST', url, {
      payload: { role: 'user', content: '你好' },
      headers: { 'idempotency-key': 'k1' },
    });

  // 第一次写入是 201，带同一个 Idempotency-Key 重发是 200，两种都要符合规格
  expectMatchesSpec('post', '/api/sessions/{id}/messages', await send());
  expectMatchesSpec('post', '/api/sessions/{id}/messages', await send());
  expectMatchesSpec('get', '/api/sessions/{id}/messages', await call('GET', url));
});
// endregion messages

// region errors
test('出错时：401、400、404、429 的响应体都符合规格', async () => {
  const { call, newSession } = setup({ messageQuota: 0 });
  const id = await newSession();
  const message = { role: 'user', content: '额度是 0' };
  const cases = [
    ['post', '/api/sessions', await call('POST', '/api/sessions', { as: null }), 401],
    [
      'post',
      '/api/sessions',
      await call('POST', '/api/sessions', { payload: { title: ' ' } }),
      400,
    ],
    ['get', '/api/sessions/{id}', await call('GET', `/api/sessions/${id}`, { as: 'bob' }), 404],
    [
      'post',
      '/api/sessions/{id}/messages',
      await call('POST', `/api/sessions/${id}/messages`, { payload: message }),
      429,
    ],
  ] as const;
  for (const [method, path, response, status] of cases) {
    expectMatchesSpec(method, path, response);
    expect(response.statusCode).toBe(status);
  }
});
// endregion errors
