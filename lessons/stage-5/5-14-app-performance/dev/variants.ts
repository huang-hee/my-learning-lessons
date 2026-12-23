// 起始代码、只改一处、全部改完：每份都用生产构建，在 127.0.0.1 上提供，带 gzip。
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bundle, type Options } from './build.ts';

const lesson = resolve(import.meta.dirname, '..');

// region changes
/** 每一处改动涉及哪几个文件 */
export const changes = {
  加载: ['app/export-loader.ts'],
  按帧合并: ['projection/run-store.ts'],
  渲染范围: ['app/RunScreen.tsx', 'session/SessionView.tsx'],
  搜索: ['run/step-search.ts', 'run/TimelinePanel.tsx'],
  缓存: ['projection/run-cache.ts'],
};
// endregion changes
export type Change = keyof typeof changes;

/** 从起始代码出发，只换上这几处改动 */
export function variant(names: readonly Change[], from = `${lesson}/solution`): [string, Options] {
  const files = names.flatMap((name) => changes[name]);
  return [`${lesson}/starter`, { replace: { from: resolve(from), files } }];
}

const types: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

export async function serve(root: string, options: Options = {}) {
  const { files, maps } = await bundle(root, options);
  // 源码映射留在脚本手里，不提供给浏览器
  const pages = [...files].filter(([path]) => !path.endsWith('.map'));
  const zipped = new Map(pages.map(([path, body]) => [path, gzipSync(body)]));
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://page');
    const path = pathname === '/' ? '/index.html' : pathname;
    const body = zipped.get(path);
    if (!body) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'content-type': types[path.split('.').at(-1)!] ?? 'application/octet-stream',
      'content-encoding': 'gzip',
      'cache-control': 'no-store',
    });
    response.end(body);
  });
  await new Promise<void>((done, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', done);
  });
  return {
    maps,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    async close() {
      const closed = new Promise((done) => server.close(done));
      server.closeAllConnections();
      await closed;
    },
  };
}
