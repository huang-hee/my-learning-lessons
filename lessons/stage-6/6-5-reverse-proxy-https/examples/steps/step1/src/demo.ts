import { once } from 'node:events';
import { createServer } from 'node:http';
import { makeHandler } from './index.ts';
import { observe, printObservation } from './probe.ts';

const server = createServer(makeHandler()).listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未取得本机端口');
  console.log('第 1 幕｜本机直连 Node');
  printObservation(await observe(new URL(`http://127.0.0.1:${address.port}/events`)));
} catch (error) {
  console.log(`观察失败：${error instanceof Error ? error.message : String(error)}`);
} finally {
  server.close();
}

console.log('第 2 幕｜用只有首段的样本核对判断');
printObservation({ frames: ['差旅制度 v2'], timing: { firstMs: 10 } });
