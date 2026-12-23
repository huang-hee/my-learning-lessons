// 把一份页面代码打包成开发构建，在 127.0.0.1 上提供给浏览器。5.9 的判题也用这一份。
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { relative } from 'node:path';
import react from '@vitejs/plugin-react';
import { build, type Rolldown } from 'vite';
import { environmentProblem } from './browser.ts';

type BuildError = Error & { id?: string; loc?: { line?: number }; frame?: string };

/** 页面代码打包不了：语法错误、导入的文件或名字不存在 */
export class PageBuildError extends Error {}

export async function bundle(
  root: string,
  mode: 'development' | 'production' = 'development',
): Promise<Map<string, string | Uint8Array>> {
  const before = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = mode;
  let output: Rolldown.RolldownOutput;
  try {
    output = (await build({
      root,
      mode,
      configFile: false,
      logLevel: 'silent',
      plugins: [react()],
      // 练习目录通过链接使用课程目录的依赖，确保整页只有一份 React
      resolve: { dedupe: ['react', 'react-dom', '@xyflow/react'] },
      build: { write: false, minify: mode === 'production', target: 'esnext', sourcemap: 'hidden' },
    })) as Rolldown.RolldownOutput;
  } catch (cause) {
    const error = cause as BuildError;
    const file = error.id ? relative(root, error.id.split('?')[0]!) : undefined;
    const place = file ? `${file}${error.loc?.line ? ` 第 ${error.loc.line} 行` : ''}` : '页面代码';
    throw new PageBuildError(
      `发生了什么：打包页面代码，${place}没有通过。\n期望：代码能通过打包\n实际：${error.message
        .replaceAll(`${root}/`, '')
        .split('\n')
        .slice(0, 12)
        .join('\n')}`,
      { cause },
    );
  } finally {
    process.env['NODE_ENV'] = before;
  }
  return new Map(
    output.output.map((file) => [
      `/${file.fileName}`,
      file.type === 'chunk' ? file.code : file.source,
    ]),
  );
}

export async function serve(files: ReadonlyMap<string, string | Uint8Array>) {
  const types: Record<string, string> = {
    html: 'text/html',
    js: 'text/javascript',
    css: 'text/css',
    svg: 'image/svg+xml',
  };
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://page').pathname;
    const name = path === '/' ? '/index.html' : path;
    const body = files.get(name);
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    const type = types[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(body);
  });
  await new Promise<void>((resolve) => {
    server.once('error', (error) => environmentProblem(`页面服务没有启动起来：${error.message}`));
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
