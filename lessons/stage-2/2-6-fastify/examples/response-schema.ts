// 响应 Schema：没声明的字段不会出现在响应里。
// 在课程目录下运行：node examples/response-schema.ts
import Fastify from 'fastify';

// region row
/** 存储层返回的一行：除了要给前端看的，还有内部用的列 */
const row = {
  id: 'ses_1',
  owner_id: 'user_a',
  title: '第一个会话',
  created_at: '2026-01-02T03:04:05.678Z',
  prompt_tokens: 1234,
};
// endregion row

// region routes
const app = Fastify();
app.get('/without-schema', () => ({ session: row }));
app.get(
  '/with-schema',
  {
    schema: {
      response: {
        200: {
          type: 'object',
          properties: {
            session: {
              type: 'object',
              properties: { id: { type: 'string' }, title: { type: 'string' } },
            },
          },
        },
      },
    },
  },
  () => ({ session: row }),
);
// endregion routes

for (const url of ['/without-schema', '/with-schema']) {
  console.log(`${url}：${(await app.inject(url)).body}`);
}
