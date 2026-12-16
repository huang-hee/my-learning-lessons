/* eslint-disable @typescript-eslint/prefer-promise-reject-errors, @typescript-eslint/require-await -- 示例故意抛出不是 Error 的值；模型是异步生成器，示例里的不用等待 */
// pnpm lesson demo 2.8 的示例：分四幕看同一个服务怎么报错。--mine 时运行学习者自己的代码。
import { buildJudgeApp, call, memoryRepository, type Model } from '../tests/harness.ts';

function show(reply: { status: number; text: string }): void {
  console.log(`   → ${reply.status} ${reply.text}`);
}

console.log('① 请求体有两处不合法，还多了一个字段：一次全部报出来');
{
  const { app } = await buildJudgeApp();
  const created = await call(app, 'POST', '/api/sessions', { payload: { title: '演示' } });
  const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
  console.log(`   POST /api/sessions/${id}/messages {"role":"system","content":42,"pinned":true}`);
  show(
    await call(app, 'POST', `/api/sessions/${id}/messages`, {
      payload: { role: 'system', content: 42, pinned: true },
    }),
  );
  console.log('   GET /api/sessions?limit=abc');
  show(await call(app, 'GET', '/api/sessions?limit=abc'));
}

console.log('\n② 数据库报错：响应里只有统一的说法，原文和原因链进了日志');
{
  const repository = memoryRepository();
  repository.get = () =>
    Promise.reject(
      new Error("no such column: passwd in SELECT id, passwd FROM users WHERE name = 'alice'", {
        cause: new Error('数据库连接刚刚重连过'),
      }),
    );
  const { app, logs } = await buildJudgeApp({ repository });
  console.log('   GET /api/sessions/ses_1（请求头 x-request-id: demo-req-1）');
  const reply = await call(app, 'GET', '/api/sessions/ses_1', {
    headers: { 'x-request-id': 'demo-req-1' },
  });
  show(reply);
  console.log(`   响应头 x-request-id：${String(reply.headers['x-request-id'])}`);
  for (const line of logs) {
    const entry = JSON.parse(line) as {
      level: number;
      reqId?: string;
      msg?: string;
      err?: { message?: string };
    };
    if (entry.level >= 50) {
      console.log(
        `   日志：reqId=${entry.reqId} msg=${entry.msg} err.message=${JSON.stringify(entry.err?.message)}`,
      );
    }
  }
}

console.log('\n③ 抛出的不是 Error：字符串里带着令牌');
{
  const repository = memoryRepository();
  repository.get = () => Promise.reject('内部令牌 sk-test-123 已过期');
  const { app } = await buildJudgeApp({ repository });
  show(await call(app, 'GET', '/api/sessions/ses_1'));
}

console.log('\n④ 回复流发了两段之后模型出错：状态码已经是 200，只能发 error 事件');
{
  const failing: Model = async function* () {
    yield '你';
    yield '好';
    throw new Error('上游模型服务返回 502，密钥 sk-upstream-xyz');
  };
  const { app } = await buildJudgeApp({ model: failing });
  const created = await call(app, 'POST', '/api/sessions', { payload: { title: '演示' } });
  const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
  const reply = await call(app, 'POST', `/api/sessions/${id}/reply`);
  console.log(`   → ${reply.status}`);
  for (const line of reply.text.trim().split('\n')) if (line !== '') console.log(`     ${line}`);
}

console.log('\n⑤ 模型一片都没给就出错：响应头还没发，还能回普通的错误响应');
{
  const unreachable: Model = () => ({
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.reject(new Error('连不上模型服务 10.0.0.7:443')),
    }),
  });
  const { app } = await buildJudgeApp({ model: unreachable });
  const created = await call(app, 'POST', '/api/sessions', { payload: { title: '演示' } });
  const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
  const reply = await call(app, 'POST', `/api/sessions/${id}/reply`);
  console.log(`   → ${reply.status} ${reply.text.trim().split('\n').join(' ')}`);
}
