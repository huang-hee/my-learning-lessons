// 连上本机的假 Agent 接口，问三次加一次取消，看流式指标。
//   node examples/stream-stats.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createReceiver } from '../dev/receiver.ts';
import { gatewayHooks } from '../solution/src/app/wire.ts';
import type { Monitor, Recorder } from '../solution/src/diagnostics/monitor.ts';
import { createGateway } from '../solution/src/gateway/gateway.ts';

const receiver = createReceiver();
const server = createServer((request, response) => receiver(request, response, () => {}));
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const recorder: Recorder = {
  record(name, data) {
    if (name !== 'reply_finished') return;
    const { first, duration, stalls, speed, outcome } = data as Record<string, number | string>;
    const ms = (value?: number | string) =>
      value === undefined ? '没有' : `${Math.round(Number(value) / 100) / 10} 秒`;
    console.log(
      `  首字 ${ms(first)}，总用时 ${ms(duration)}，停顿 ${stalls} 次，每秒 ${speed} 字，${outcome}`,
    );
  },
  reportError: (error) => console.log(`  另报一条错误：${(error as { code: string }).code}`),
};
const gateway = createGateway(
  gatewayHooks({ bind: () => recorder } as unknown as Monitor),
  (url, init) => fetch(new URL(url as string, base), init),
);

for (const title of ['正常说完', '中途停顿 2.6 秒', '说到一半断开', '0.6 秒后用户点停止']) {
  console.log(title);
  const controller = new AbortController();
  if (title.includes('停止')) setTimeout(() => controller.abort(), 600);
  await gateway.reply('住两晚能报多少？', () => {}, controller.signal).catch(() => {});
}
server.close();
server.closeAllConnections();
