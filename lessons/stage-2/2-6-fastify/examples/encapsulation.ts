// 钩子没生效：同一个「检查密钥」的插件，注册方式不同，保护的范围也不同。
// 在课程目录 lessons/stage-2/2-6-fastify 下运行：node examples/encapsulation.ts
import Fastify, { type FastifyInstance, type FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';

// region check-key
/** 没带 x-key: secret 就回 401 */
const checkKey: FastifyPluginCallback = (scope, _options, done) => {
  scope.addHook('onRequest', async (request, reply) => {
    if (request.headers['x-key'] !== 'secret')
      return reply.code(401).send({ error: 'unauthorized' });
  });
  done();
};
// endregion check-key

// region variants
const variants: Record<string, (api: FastifyInstance) => void> = {
  '① 普通插件，和路由并列注册': (api) => {
    api.register(checkKey);
    api.get('/data', () => ({ data: 42 }));
  },
  '② 用 fp 包一层再注册': (api) => {
    api.register(fp(checkKey));
    api.get('/data', () => ({ data: 42 }));
  },
};
// endregion variants

for (const [name, setup] of Object.entries(variants)) {
  const app = Fastify();
  app.get('/healthz', () => ({ ok: true }));
  app.register(
    (api, _options, done) => {
      setup(api);
      done();
    },
    { prefix: '/api' },
  );
  await app.ready();
  const data = await app.inject('/api/data');
  const health = await app.inject('/healthz');
  console.log(
    `${name}：不带密钥 GET /api/data → ${data.statusCode}，GET /healthz → ${health.statusCode}`,
  );
}
