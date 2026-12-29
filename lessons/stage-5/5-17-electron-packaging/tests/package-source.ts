import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Behaviour = 'normal' | 'tampered' | 'endless' | 'silent' | 'slow' | 'cut' | 'error';

/** 「一直发」最多发这么多，免得练习代码把内存撑满 */
const ENDLESS_BYTES = 24 * 1024 * 1024;

/** 判题用的下载服务器，端口由系统分配，只听本机 */
export async function withPackageSource(run: (source: PackageSource) => Promise<void>) {
  const content = new Uint8Array(300_000).map((_, index) => (index * 31) % 251);
  let behaviour: Behaviour = 'normal';
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    respond(response, content, behaviour);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({
      content,
      file: {
        platform: 'darwin',
        arch: 'arm64',
        url: `http://127.0.0.1:${port}/package.zip`,
        size: content.byteLength,
        sha256: createHash('sha256').update(content).digest('hex'),
      },
      behave: (next) => void (behaviour = next),
      requests: () => requests,
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export interface PackageSource {
  content: Uint8Array;
  file: { platform: 'darwin'; arch: 'arm64'; url: string; size: number; sha256: string };
  behave: (next: Behaviour) => void;
  requests: () => number;
}

function respond(response: ServerResponse, content: Uint8Array, behaviour: Behaviour) {
  const half = content.subarray(0, content.byteLength / 2);
  // 对方提前断开时写入会报错，这里不关心
  response.on('error', () => undefined);
  switch (behaviour) {
    case 'normal':
      response.end(content);
      return;
    case 'tampered': {
      const changed = Uint8Array.from(content);
      changed[1000] = (changed[1000] ?? 0) ^ 1;
      response.end(changed);
      return;
    }
    case 'error':
      // 错误页比安装包还大，不看状态码就会当成「发多了」
      response.writeHead(503).end('维护中'.repeat(content.byteLength / 8));
      return;
    case 'cut':
      response.writeHead(200, { 'content-length': content.byteLength });
      response.write(half, () => response.destroy());
      return;
    case 'silent':
      response.write(half);
      return;
    case 'slow': {
      // 每次一个字节，隔得不久，但永远发不完
      let position = 0;
      const timer = setInterval(() => {
        response.write(content.subarray(position, ++position));
      }, 25);
      response.once('close', () => clearInterval(timer));
      return;
    }
    case 'endless': {
      let sent = 0;
      const again = () => {
        if (response.destroyed) return;
        if (sent >= ENDLESS_BYTES) {
          response.end();
          return;
        }
        sent += content.byteLength;
        if (response.write(content)) setImmediate(again);
        else response.once('drain', again);
      };
      again();
    }
  }
}
