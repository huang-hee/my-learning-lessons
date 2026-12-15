import { connect, createServer } from 'node:net';

function canConnect(host: string, port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const finish = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function canListen(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      // 本机不支持 IPv6 之类的错误与端口是否占用无关
      resolve(error.code !== 'EADDRINUSE' && error.code !== 'EACCES');
    });
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/**
 * 端口是否已被占用。
 * 既试着连接 IPv4 / IPv6 回环地址，也试着自己监听：
 * 有的程序只监听 127.0.0.1，有的只监听 ::1，单靠一种方式会漏判。
 */
export async function isPortInUse(port: number): Promise<boolean> {
  const [v4, v6] = await Promise.all([canConnect('127.0.0.1', port), canConnect('::1', port)]);
  if (v4 || v6) return true;
  return !(await canListen(port, '127.0.0.1'));
}

/** 让系统分配一个空闲端口。 */
export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** 从 port + 1 开始往后找一个空闲端口，用来给出能直接照做的换端口建议；找不到时交给系统分配。 */
export async function findFreePortAfter(port: number, attempts = 20): Promise<number> {
  for (let candidate = port + 1; candidate <= Math.min(port + attempts, 65535); candidate += 1) {
    if (!(await isPortInUse(candidate))) return candidate;
  }
  return findFreePort();
}

/** 端口被占用时给学习者看的说明：哪个端口、怎么查是谁占的、怎么换端口。 */
export function portInUseMessage(port: number, retryCommand: string): string {
  const lookup =
    process.platform === 'win32'
      ? `netstat -ano | findstr :${port}`
      : `lsof -nP -iTCP:${port} -sTCP:LISTEN`;
  return [
    `端口 ${port} 已被占用，示例没有启动。`,
    `  查看是谁占用了它：${lookup}`,
    `  关掉那个程序后重试，或者换一个端口：${retryCommand}`,
  ].join('\n');
}
