/* eslint-disable @typescript-eslint/only-throw-error, @typescript-eslint/require-await -- 示例故意抛出不是 Error 的值，看 Fastify 默认怎么处理 */
// 不设错误处理函数时，Fastify 默认怎么回应各种异常，日志里又记了什么。
// 运行：node examples/default-errors.ts
import Fastify from 'fastify';

// region routes
const logs: string[] = [];
const app = Fastify({ logger: { stream: { write: (line: string) => logs.push(line) } } });

app.get('/db-error', async () => {
  throw new Error("no such column: passwd in SELECT id, passwd FROM users WHERE name = 'alice'", {
    cause: new Error('数据库连接 db.internal:5432 刚刚重连过'),
  });
});
app.get('/throw-string', async () => {
  throw '内部令牌 sk-test-123 已过期';
});
app.get('/throw-object', async () => {
  throw { sql: 'SELECT * FROM users' };
});
app.post('/echo', async (request) => request.body);
// endregion routes

// region rethrow
// 子作用域设了错误处理函数，只处理自己认识的错误，其余的再抛出去
app.register(
  async (api) => {
    api.setErrorHandler((error) => {
      throw error;
    });
    api.get('/throw-string', async () => {
      throw '内部令牌 sk-test-123 已过期';
    });
    api.get('/throw-object', async () => {
      throw { sql: 'SELECT * FROM users' };
    });
  },
  { prefix: '/rethrown' },
);
// endregion rethrow

// region requests
for (const [method, url, payload] of [
  ['GET', '/db-error'],
  ['GET', '/throw-string'],
  ['GET', '/throw-object'],
  ['POST', '/echo', '{"title": '],
  ['GET', '/no-such-route'],
  ['GET', '/rethrown/throw-string'],
  ['GET', '/rethrown/throw-object'],
] as const) {
  const response = await app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload, headers: { 'content-type': 'application/json' } }),
  });
  console.log(`${method} ${url} → ${response.statusCode} ${response.body}`);
}
// endregion requests

console.log('\n日志里 error 级别的记录（节选 err 字段）：');
for (const line of logs) {
  const entry = JSON.parse(line) as { level: number; err?: { message?: string } | string };
  if (entry.level >= 50) {
    const err = typeof entry.err === 'object' ? (entry.err.message ?? entry.err) : entry.err;
    console.log(`  ${JSON.stringify(err)}`);
  }
}
