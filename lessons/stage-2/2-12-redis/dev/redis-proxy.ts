// 判题和示例共用：架在被测代码和 Redis 之间的 TCP 代理，用来制造交错和故障。
// hold：先把客户端发来的命令都拦住，凑够数再一起放给 Redis，让「同时到达」不靠运气；
//   也可以先放过几条再拦，让一次操作停在两条命令之间；
// freeze：连接照样开着，但两个方向都不再转发，模拟 Redis 卡住不回。
import net from 'node:net';

export interface RedisProxy {
  /** 和目标地址一样的用户名、密码、库号，只换了主机和端口 */
  readonly url: string;
  /** 从现在起拦住客户端发往 Redis 的命令；passFirst 条命令先照常放行，之后的才拦住 */
  hold(options?: { passFirst?: number }): void;
  /** 等拦住的命令达到 count 条；limitMs 内没等到返回 false */
  waitHeld(count: number, limitMs: number): Promise<boolean>;
  /** 把拦住的命令一起放出去，之后照常转发 */
  release(): void;
  /** 两个方向都不再转发，连接保持打开 */
  freeze(): void;
  /** 断开现在所有的连接（客户端会自己重连），代理继续接受新连接 */
  disconnect(): void;
  close(): Promise<void>;
}

/** 数完整的 RESP 命令（*N\r\n 加 N 个 $长度\r\n内容\r\n），最多数 max 条，返回条数和用掉的字节数 */
function countCommands(data: Buffer, max = Infinity): { count: number; used: number } {
  let count = 0;
  let at = 0;
  const line = (from: number) => {
    const end = data.indexOf('\r\n', from);
    return end === -1 ? null : { text: data.subarray(from + 1, end).toString(), next: end + 2 };
  };
  for (;;) {
    if (count >= max) return { count, used: at };
    const head = line(at);
    if (head === null || data[at] !== 0x2a) return { count, used: at };
    let next = head.next;
    let complete = true;
    for (let i = 0; i < Number(head.text); i += 1) {
      const size = line(next);
      if (size === null) {
        complete = false;
        break;
      }
      next = size.next + Number(size.text) + 2;
      if (next > data.length) {
        complete = false;
        break;
      }
    }
    if (!complete) return { count, used: at };
    count += 1;
    at = next;
  }
}

export async function startRedisProxy(
  targetUrl: string,
  options: { port?: number } = {},
): Promise<RedisProxy> {
  const target = new URL(targetUrl);
  const targetPort = Number(target.port || 6379);
  let holding = false;
  let frozen = false;
  let heldCount = 0;
  let passing = 0;
  const releases: (() => void)[] = [];
  const sockets = new Set<net.Socket>();

  const server = net.createServer((client) => {
    const upstream = net.connect(targetPort, target.hostname);
    sockets.add(client).add(upstream);
    const held: Buffer[] = [];
    let partial = Buffer.alloc(0);
    // 放行前几条命令时，还没收全的那条命令
    let passingPart = Buffer.alloc(0);
    const flush = () => {
      if (passingPart.length > 0) upstream.write(passingPart);
      passingPart = Buffer.alloc(0);
      for (const chunk of held.splice(0)) upstream.write(chunk);
    };
    releases.push(flush);
    client.on('data', (received: Buffer) => {
      if (frozen) return;
      if (!holding) {
        upstream.write(received);
        return;
      }
      let chunk = received;
      if (passing > 0) {
        const data = Buffer.concat([passingPart, chunk]);
        const counted = countCommands(data, passing);
        passing -= counted.count;
        if (counted.used > 0) upstream.write(data.subarray(0, counted.used));
        if (passing > 0) {
          passingPart = data.subarray(counted.used);
          return;
        }
        passingPart = Buffer.alloc(0);
        chunk = data.subarray(counted.used);
        if (chunk.length === 0) return;
      }
      held.push(chunk);
      const counted = countCommands(Buffer.concat([partial, chunk]));
      heldCount += counted.count;
      partial = Buffer.concat([partial, chunk]).subarray(counted.used);
    });
    upstream.on('data', (chunk) => {
      if (!frozen) client.write(chunk);
    });
    const end = () => {
      client.destroy();
      upstream.destroy();
      sockets.delete(client);
      sockets.delete(upstream);
    };
    client.on('error', end).on('close', end);
    upstream.on('error', end).on('close', end);
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  const url = new URL(targetUrl);
  url.hostname = '127.0.0.1';
  url.port = String(port);

  return {
    url: url.toString(),
    hold(options = {}) {
      holding = true;
      heldCount = 0;
      passing = options.passFirst ?? 0;
    },
    async waitHeld(count, limitMs) {
      const deadline = Date.now() + limitMs;
      while (heldCount < count) {
        if (Date.now() > deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return true;
    },
    release() {
      holding = false;
      passing = 0;
      for (const flush of releases) flush();
    },
    freeze() {
      frozen = true;
    },
    disconnect() {
      for (const socket of sockets) socket.destroy();
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** 一个没有程序在监听的端口：连上去立刻被拒绝 */
export async function closedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** 只接受连接、从不回应的服务：连得上，但什么都等不到 */
export async function startSilentServer(): Promise<{ url: string; close(): Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  return {
    url: `redis://127.0.0.1:${port}`,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
