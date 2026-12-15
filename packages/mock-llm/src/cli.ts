import { parseArgs } from 'node:util';
import { scenarios } from './scenarios.ts';
import { startMockLlm } from './server.ts';

const DEFAULT_PORT = 4010;

const { values } = parseArgs({
  options: { port: { type: 'string' }, host: { type: 'string' } },
});
const portText = values.port ?? process.env.MOCK_LLM_PORT ?? String(DEFAULT_PORT);
const port = Number(portText);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`端口不合法：${portText}`);
  process.exit(1);
}

try {
  const server = await startMockLlm({ port, host: values.host ?? '127.0.0.1' });
  console.log(`模拟模型服务已启动：${server.baseUrl}`);
  console.log('在用户消息里写 [[scenario:名称]] 选择场景：');
  for (const scenario of scenarios.values()) {
    console.log(`  ${scenario.name.padEnd(16)}${scenario.description}`);
  }

  const shutdown = () => {
    server.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(
      `端口 ${port} 已被占用。换一个端口：MOCK_LLM_PORT=4011 pnpm mock-llm，或 pnpm mock-llm --port 4011`,
    );
    process.exit(1);
  }
  throw error;
}
