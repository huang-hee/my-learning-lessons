// 启动服务：node src/main.ts，端口默认 5425，可用环境变量 PORT 换。
// 演示用的密钥：demo-key（用户 user_demo），demo-key-2（用户 user_other）。
import { buildApp } from './app.ts';
import { demoModel } from './demo-model.ts';
import { memorySessionStore } from './sessions.ts';

const app = buildApp({
  model: demoModel,
  apiKeys: new Map([
    ['demo-key', 'user_demo'], // secrets-scan: allow
    ['demo-key-2', 'user_other'], // secrets-scan: allow
  ]),
  sessions: memorySessionStore([
    {
      id: 'ses_demo',
      owner_id: 'user_demo',
      title: '演示会话',
      created_at: '2026-01-02T03:04:05.678Z',
      updated_at: '2026-01-02T03:04:05.678Z',
      prompt_tokens: 1234, // 存储层多出来的一列，响应里不该出现
    },
  ]),
  logger: true,
});

await app.listen({ port: Number(process.env['PORT'] ?? 5425), host: '127.0.0.1' });

// region signals
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}
// endregion signals
