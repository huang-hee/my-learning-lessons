// 钩子的执行顺序：正常请求、处理函数抛错、请求体校验失败、路由不存在。
// 在课程目录下运行：node examples/hook-order.ts
import Fastify from 'fastify';

const order: string[] = [];
const app = Fastify();

// region hooks
const mark = (name: string) => order.push(name);
app.addHook('onRequest', (_request, _reply, done) => {
  mark('onRequest');
  done();
});
app.addHook('preParsing', (_request, _reply, payload, done) => {
  mark('preParsing');
  done(null, payload);
});
app.addHook('preValidation', (_request, _reply, done) => {
  mark('preValidation');
  done();
});
app.addHook('preHandler', (_request, _reply, done) => {
  mark('preHandler');
  done();
});
app.addHook('preSerialization', (_request, _reply, payload, done) => {
  mark('preSerialization');
  done(null, payload);
});
app.addHook('onError', (_request, _reply, _error, done) => {
  mark('onError');
  done();
});
app.addHook('onSend', (_request, _reply, payload, done) => {
  mark('onSend');
  done(null, payload);
});
app.addHook('onResponse', (_request, _reply, done) => {
  mark('onResponse');
  done();
});
// endregion hooks

app.post('/ok', { schema: { body: { type: 'object', required: ['name'] } } }, () => {
  order.push('【处理函数】');
  return { ok: true };
});
app.get('/boom', () => {
  order.push('【处理函数】');
  throw new Error('数据库连不上');
});

for (const [title, options] of [
  ['正常请求', { method: 'POST', url: '/ok', payload: { name: 'a' } }],
  ['处理函数抛错', { method: 'GET', url: '/boom' }],
  ['请求体校验失败', { method: 'POST', url: '/ok', payload: {} }],
  ['路由不存在', { method: 'GET', url: '/nope' }],
] as const) {
  order.length = 0;
  const reply = await app.inject(options);
  console.log(`${title}（${reply.statusCode}）：${order.join(' → ')}`);
}
