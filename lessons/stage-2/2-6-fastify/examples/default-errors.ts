// 不做任何错误处理时，Fastify 默认怎么回复各种错误。
// 在课程目录下运行：node examples/default-errors.ts
import Fastify from 'fastify';

// region app
const app = Fastify({ bodyLimit: 100 }); // 演示用：请求体上限改成 100 字节
app.post(
  '/echo',
  { schema: { body: { type: 'object', required: ['name'] } } },
  (request) => request.body,
);
app.get('/boom', () => {
  throw new Error('连接 10.0.0.5:5432 失败：密码错误');
});
// endregion app

for (const [title, options] of [
  [
    '请求体不是合法的 JSON',
    {
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{"name":',
    },
  ],
  ['请求体不符合 Schema', { method: 'POST', url: '/echo', payload: {} }],
  ['请求体超过 bodyLimit', { method: 'POST', url: '/echo', payload: { name: 'x'.repeat(200) } }],
  ['路由不存在', { method: 'GET', url: '/nope' }],
  ['处理函数抛错', { method: 'GET', url: '/boom' }],
] as const) {
  const reply = await app.inject(options);
  const connection = reply.headers.connection === 'close' ? '，Connection: close' : '';
  console.log(`${title}：${reply.statusCode}${connection}\n   ${reply.body}`);
}
