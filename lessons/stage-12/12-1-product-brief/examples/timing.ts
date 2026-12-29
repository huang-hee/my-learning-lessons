// 从客户端计时：一次请求什么时候算「有应答了」。node examples/timing.ts
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';

const TIMEOUT_MS = 1_200;

// region server
const server = createServer((request, response) => {
  void (async () => {
    if (request.url === '/answers') {
      // 流式：响应头马上发出去，保活注释先到，第一段文字要等模型
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': keep-alive\n\n');
      await sleep(300);
      response.write('event: message.delta\ndata: {"delta":"发票丢了"}\n\n');
      await sleep(600);
      response.end('event: run.completed\ndata: {}\n\n');
    } else if (request.url === '/tasks') {
      // 异步：收下任务就给回执，活在后台慢慢干
      await sleep(80);
      response.writeHead(202).end('{"runId":"run-7"}');
      await sleep(400);
      console.log('  （服务端：run-7 在后台做完了，不计入入口延迟）');
    } else {
      // 卡住：比客户端愿意等的时间更久
      await sleep(1_500);
      response.writeHead(200).end('{}');
    }
  })().catch(() => response.destroy());
});
// endregion server
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// region client
/** 一条 SSE 里有没有业务事件：冒号开头的是注释，只用来保活 */
const hasBusinessEvent = (text: string) => /^event: /m.test(text);

async function measure(path: string): Promise<void> {
  const started = performance.now();
  const elapsed = () => `${Math.round(performance.now() - started)} ms`;
  try {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    console.log(`${path}  响应头 ${elapsed()}`);
    let entry: string | undefined;
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      const text = decoder.decode(chunk as Uint8Array, { stream: true });
      const streaming = response.headers.get('content-type') === 'text/event-stream';
      if (!streaming || hasBusinessEvent(text)) entry ??= elapsed();
    }
    console.log(`${path}  入口应答 ${entry}，全部收完 ${elapsed()}`);
  } catch (error) {
    // 客户端不等了：没有应答，记成 timeout，留在可用性的分母里
    console.log(`${path}  ${(error as Error).name}，等了 ${elapsed()}`);
  }
}
// endregion client

await measure('/answers');
await measure('/tasks');
await sleep(450);
await measure('/stuck');
server.closeAllConnections();
server.close();
