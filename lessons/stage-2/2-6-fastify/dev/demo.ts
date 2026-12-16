// pnpm lesson demo 2.6 的示例：分五幕看 Fastify 版的服务。--mine 时运行学习者自己的代码。
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type * as AppModule from '../solution/src/app.ts';
import type { ChatModel } from '../solution/src/model.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { buildApp } = (await import(join(target, 'src', 'app.ts'))) as typeof AppModule;

/** 每 150 毫秒给出一片，共 5 片 */
const model: ChatModel = async function* (_messages, signal) {
  for (const piece of ['一', '二', '三', '四', '五']) {
    await sleep(150, undefined, { signal });
    yield piece;
  }
};

const app = buildApp({
  model,
  apiKeys: new Map([['demo-key', 'user_demo']]), // secrets-scan: allow
  sessions: {
    get: (id) =>
      Promise.resolve(
        id === 'ses_demo'
          ? {
              id: 'ses_demo',
              owner_id: 'user_demo',
              title: '演示会话',
              created_at: '2026-01-02T03:04:05.678Z',
              updated_at: '2026-01-02T03:04:05.678Z',
              prompt_tokens: 1234,
            }
          : null,
      ),
  },
});
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
const AUTH = { authorization: 'Bearer demo-key' };
const BODY = JSON.stringify({ messages: [{ role: 'user', content: '你好' }] });

/** 发请求，打印状态码、指定的响应头和响应体（流式的逐段打印） */
function call(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
  t0 = Date.now(),
): Promise<void> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
      const id = res.headers['x-request-id'];
      console.log(
        `   ${method} ${path} → ${res.statusCode}，x-request-id: ${typeof id === 'string' ? id : '（没有）'}`,
      );
      res.on('data', (chunk: Buffer) => {
        for (const block of chunk
          .toString()
          .split('\n\n')
          .filter((b) => b.trim() !== '')) {
          console.log(
            `   第 ${Date.now() - t0} 毫秒：${block.replaceAll('\n', '  ').slice(0, 170)}`,
          );
        }
      });
      res.on('end', resolve);
      res.on('error', () => resolve());
    });
    req.on('error', () => resolve());
    req.end(body);
  });
}

console.log('第一幕：带着密钥和请求编号发问，回复逐片到达');
await call(
  'POST',
  '/api/chat',
  { ...AUTH, 'content-type': 'application/json', 'x-request-id': 'demo-1' },
  BODY,
);

console.log('\n第二幕：没带密钥访问 /api，和不需要密钥的 /healthz');
await call('POST', '/api/chat', { 'content-type': 'application/json' }, BODY);
await call('GET', '/healthz', {});

console.log('\n第三幕：查询会话。存储层那一行还有 owner_id 和 prompt_tokens');
await call('GET', '/api/sessions/ses_demo', AUTH);

console.log('\n第四幕：请求体不符合 Schema，Fastify 默认的 400 响应');
await call('POST', '/api/chat', { ...AUTH, 'content-type': 'application/json' }, '{"messages":[]}');

console.log('\n第五幕：回复进行到一半时调用 app.close()');
{
  const t0 = Date.now();
  const streaming = call(
    'POST',
    '/api/chat',
    { ...AUTH, 'content-type': 'application/json' },
    BODY,
    t0,
  );
  await sleep(400);
  console.log(`   第 ${Date.now() - t0} 毫秒：调用 app.close()`);
  const giveUp = setTimeout(() => {
    console.log('   3 秒后 app.close() 还没返回：在途的流没有被结束');
    process.exit(0);
  }, 3000);
  await app.close();
  clearTimeout(giveUp);
  console.log(`   第 ${Date.now() - t0} 毫秒：app.close() 返回`);
  await streaming;
}
