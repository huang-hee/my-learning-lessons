import { createReadStream, existsSync, statSync, type Stats } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGzip } from 'node:zlib';
import { statExact } from './exact-path.ts';

/** 与 GitHub Pages 项目站点的路径一致，也是 Rspress 配置里的 base */
export const BASE = '/my-learning-lessons/';
export const DEFAULT_PORT = 4173;
// 与 GitHub Pages 默认的缓存时长一致，预览时能看到相同的缓存行为
const CACHE_CONTROL = 'max-age=600';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const COMPRESSIBLE = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.map',
  '.svg',
  '.txt',
  '.xml',
]);

export interface PreviewOptions {
  /** 构建产物目录，即 site/doc_build */
  root: string;
  base?: string;
}

type Resolved =
  | { kind: 'file'; file: string; stats: Stats }
  | { kind: 'redirect'; location: string }
  | { kind: 'notFound' };

function statFile(file: string): Stats | undefined {
  try {
    return statSync(file);
  } catch {
    return undefined;
  }
}

/** 按 GitHub Pages 的规则找文件：目录补斜杠、目录取 index.html、找不到再试 .html */
function resolveRequest(root: string, base: string, pathname: string): Resolved {
  if (`${pathname}/` === base) return { kind: 'redirect', location: base };
  if (!pathname.startsWith(base)) return { kind: 'notFound' };

  let relative: string;
  try {
    relative = decodeURIComponent(pathname.slice(base.length));
  } catch {
    return { kind: 'notFound' };
  }
  const target = path.resolve(root, relative);
  // 防止 ../ 跳出产物目录
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return { kind: 'notFound' };

  // 文件名大小写不对时按找不到处理，与 GitHub Pages 一致
  const inRoot = path.relative(root, target);
  const stats = statExact(root, inRoot);
  if (stats?.isDirectory()) {
    if (!pathname.endsWith('/')) return { kind: 'redirect', location: `${pathname}/` };
    const index = path.join(target, 'index.html');
    const indexStats = statExact(root, path.join(inRoot, 'index.html'));
    return indexStats?.isFile()
      ? { kind: 'file', file: index, stats: indexStats }
      : { kind: 'notFound' };
  }
  if (stats?.isFile()) return { kind: 'file', file: target, stats };

  const html = `${target}.html`;
  const htmlStats = pathname.endsWith('/') ? undefined : statExact(root, `${inRoot}.html`);
  return htmlStats?.isFile()
    ? { kind: 'file', file: html, stats: htmlStats }
    : { kind: 'notFound' };
}

function acceptsGzip(request: IncomingMessage): boolean {
  const header = request.headers['accept-encoding'];
  const value = Array.isArray(header) ? header.join(',') : (header ?? '');
  return /\bgzip\b/.test(value);
}

async function sendFile(
  request: IncomingMessage,
  response: ServerResponse,
  file: string,
  stats: Stats,
  status: number,
): Promise<void> {
  const ext = path.extname(file).toLowerCase();
  const gzip = COMPRESSIBLE.has(ext) && acceptsGzip(request);
  response.statusCode = status;
  response.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
  response.setHeader('Cache-Control', CACHE_CONTROL);
  response.setHeader('Last-Modified', stats.mtime.toUTCString());
  response.setHeader('Vary', 'Accept-Encoding');
  if (gzip) response.setHeader('Content-Encoding', 'gzip');
  else response.setHeader('Content-Length', stats.size);

  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  await (gzip
    ? pipeline(createReadStream(file), createGzip(), response)
    : pipeline(createReadStream(file), response));
}

async function sendNotFound(
  request: IncomingMessage,
  response: ServerResponse,
  root: string,
): Promise<void> {
  const page = path.join(root, '404.html');
  const stats = statFile(page);
  if (stats?.isFile()) {
    await sendFile(request, response, page, stats, 404);
    return;
  }
  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('404 Not Found');
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  root: string,
  base: string,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end();
    return;
  }
  const url = new URL(request.url ?? '/', 'http://localhost');
  const resolved = resolveRequest(root, base, url.pathname);
  if (resolved.kind === 'redirect') {
    response.writeHead(301, { Location: `${resolved.location}${url.search}` });
    response.end();
    return;
  }
  if (resolved.kind === 'notFound') {
    await sendNotFound(request, response, root);
    return;
  }
  await sendFile(request, response, resolved.file, resolved.stats, 200);
}

export function createPreviewServer(options: PreviewOptions): Server {
  const root = path.resolve(options.root);
  const base = options.base ?? BASE;
  return createServer((request, response) => {
    handle(request, response, root, base).catch((error: unknown) => {
      // 客户端中途断开时 pipeline 会报错，此时响应已无法再写
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(error instanceof Error ? error.message : String(error));
    });
  });
}

function readPort(): number {
  // pnpm 会把 `pnpm preview -- --port 1234` 里的 `--` 原样传进来，去掉它再解析，否则后面的参数都被当成位置参数
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const { values } = parseArgs({ args, options: { port: { type: 'string' } }, strict: false });
  const raw = typeof values.port === 'string' ? values.port : process.env.PORT;
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`端口不合法：${raw}`);
  }
  return port;
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../doc_build', import.meta.url));
  if (!existsSync(root)) {
    console.error(`找不到构建产物：${root}\n先运行 pnpm run build`);
    process.exit(1);
  }
  const port = readPort();
  const server = createPreviewServer({ root });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用，可用 --port <端口> 或环境变量 PORT 换一个端口`);
    } else {
      console.error(error);
    }
    process.exit(1);
  });
  // 只监听本机：预览服务只给自己看，不暴露到局域网
  server.listen(port, '127.0.0.1', () => {
    console.log(`预览地址：http://localhost:${port}${BASE}`);
  });

  // 显式处理退出信号：后台启动的进程会继承「忽略 SIGINT」，注册处理函数后才能被 Ctrl+C / kill -INT 结束；
  // 浏览器的长连接也一并断开，不等它们自己超时
  let stopping = false;
  const stop = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    server.closeAllConnections();
    server.close(() => process.exit(signal === 'SIGINT' ? 130 : 0));
    // 兜底：关不掉也在 2 秒后退出
    setTimeout(() => process.exit(1), 2000).unref();
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);

  // pnpm 在没有终端时不会把信号转给脚本：父进程没了（被收养到 1 号进程）就自己退出，不留下占用端口的进程
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) stop('SIGTERM');
  }, 1000).unref();
}
