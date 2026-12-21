import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { buildDesktop, freePort, startStack, startWeb } from './stack.mjs';

const controller = new AbortController();
const { signal } = controller;
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

let stack;
let web;
let desktop;
let terminal;
try {
  const { values } = parseArgs({ options: { desktop: { type: 'boolean' } } });
  const configuredPort = Number(process.env.WORKBENCH_WEB_PORT ?? 5178);
  if (!Number.isInteger(configuredPort) || configuredPort < 0 || configuredPort > 65535) {
    throw new Error('WORKBENCH_WEB_PORT 必须是 0～65535 的整数');
  }
  const port = configuredPort || (await freePort());
  if (values.desktop) console.log('正在构建桌面核对窗口，首次编译可能需要几分钟。');
  const launch = values.desktop ? await buildDesktop(signal) : undefined;

  console.log('正在构建 Rust 网关、策略边车、Go 执行器和 Java 企业连接器，启动工作台');
  stack = await startStack(signal, { origin: `http://127.0.0.1:${port}` });
  web = await startWeb(stack.address, port, signal);
  signal.throwIfAborted();
  console.log(`打开工作台 ${web.origin}/#token=${stack.demoKey}`);
  console.log(`手动输入凭据 ${web.origin}/`);
  console.log(`本次启动的演示凭据 ${stack.demoKey}`);
  console.log('停止工作台请按 Ctrl+C');
  if (launch) {
    const open = () => {
      if (desktop || signal.aborted) return;
      const child = launch(stack);
      desktop = child;
      void child.finished.then(([code, reason]) => {
        desktop = undefined;
        if (signal.aborted) return;
        if (code !== 0) console.error(child.error(`已退出（${reason ?? code}）`).message);
        console.log(
          terminal ? '桌面窗口已关闭。输入 d 再回车，可在同一工作区重新打开。' : '桌面窗口已关闭。',
        );
      });
    };
    if (process.stdin.isTTY) {
      terminal = createInterface({ input: process.stdin, output: process.stdout });
      terminal.on('SIGINT', stop);
      terminal.on('line', (line) => {
        if (line.trim() === 'd') open();
      });
      terminal.once('close', () => {
        terminal = undefined;
      });
    }
    open();
  }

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
  terminal?.close();
  for (const result of await Promise.allSettled([desktop?.stop(), web?.stop(), stack?.close()])) {
    if (result.status === 'rejected') {
      console.error(result.reason);
      process.exitCode = 1;
    }
  }
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
}
