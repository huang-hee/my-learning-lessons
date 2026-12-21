import { once } from 'node:events';
import { freePort, startStack, startWeb } from './stack.mjs';

const controller = new AbortController();
const { signal } = controller;
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

let stack;
let web;
try {
  const configuredPort = Number(process.env.WORKBENCH_WEB_PORT ?? 5178);
  if (!Number.isInteger(configuredPort) || configuredPort < 0 || configuredPort > 65535) {
    throw new Error('WORKBENCH_WEB_PORT 必须是 0～65535 的整数');
  }
  const port = configuredPort || (await freePort());

  console.log('正在构建 Rust 网关、策略边车、Go 执行器和 Java 企业连接器，启动工作台');
  stack = await startStack(signal, { origin: `http://127.0.0.1:${port}` });
  web = await startWeb(stack.address, port, signal);
  signal.throwIfAborted();
  console.log(`打开工作台 ${web.origin}/#token=${stack.demoKey}`);
  console.log(`手动输入凭据 ${web.origin}/`);
  console.log(`本次启动的演示凭据 ${stack.demoKey}`);
  console.log('停止工作台请按 Ctrl+C');

  await Promise.race([
    once(signal, 'abort'),
    stack.waitForExit(),
    web.finished.then(([code, reason]) => {
      throw web.error(`已退出（${reason ?? code}）`);
    }),
  ]);
} catch (error) {
  if (!signal.aborted) {
    console.error(error);
    process.exitCode = 1;
  }
} finally {
  for (const result of await Promise.allSettled([web?.stop(), stack?.close()])) {
    if (result.status === 'rejected') {
      console.error(result.reason);
      process.exitCode = 1;
    }
  }
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
}
