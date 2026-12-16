// 启动服务：node src/main.ts，端口默认 5420，可用环境变量 PORT 换。
import { demoModel } from './demo-model.ts';
import { createChatServer } from './server.ts';

const port = Number(process.env['PORT'] ?? 5420);
const chat = createChatServer({ model: demoModel });
chat.server.listen(port, '127.0.0.1', () => {
  console.log(`服务已启动：http://127.0.0.1:${port}/api/chat`);
});

// region signals
// Ctrl+C（SIGINT）或部署平台要求退出（SIGTERM）时，先优雅关闭再退出
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    console.log(`收到 ${signal}，等在途的请求结束……`);
    void chat.close().then(() => console.log('已关闭'));
  });
}
// endregion signals
