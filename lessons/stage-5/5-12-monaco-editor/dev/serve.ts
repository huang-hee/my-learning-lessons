// 把一份页面代码打包成开发构建，在 127.0.0.1 上提供给浏览器。判题可以扣住或弄坏某些请求。5.13 也用这一份。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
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
  options: { minify?: boolean; input?: string } = {},
): Promise<Rolldown.RolldownOutput['output']> {
  const { minify = false, input } = options;
  const mode = minify ? 'production' : 'development';
  const before = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = mode;
  try {
    const result = (await build({
      root,
      mode,
      configFile: false,
      logLevel: 'silent',
      plugins: [react()],
      // 练习目录通过链接使用课程目录的依赖，确保整页只有一份 React
      resolve: { dedupe: ['react', 'react-dom'] },
      build: {
        write: false,
        minify,
        target: 'esnext',
        reportCompressedSize: false,
        ...(input ? { rolldownOptions: { input } } : {}),
      },
    })) as Rolldown.RolldownOutput;
    return result.output;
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
}

const types: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
};

export type Api = (request: IncomingMessage, response: ServerResponse) => void;

export interface Asset {
  path: string;
  bytes: number;
}

export class PageServer {
  readonly #files = new Map<string, string | Uint8Array>();
  readonly #server;
  /** 按到达顺序记下的请求路径 */
  readonly requests: Asset[] = [];
  /** 返回 Promise 时等它结束再回应；返回 false 时当成下载失败 */
  gate: (asset: Asset) => Promise<void> | boolean | void = () => {};
  api: Api = (_request, response) => void response.writeHead(404).end();

  constructor(output: Rolldown.RolldownOutput['output']) {
    for (const file of output)
      this.#files.set(`/${file.fileName}`, file.type === 'chunk' ? file.code : file.source);
    this.#server = createServer((request, response) => void this.#answer(request, response));
  }

  async #answer(request: IncomingMessage, response: ServerResponse) {
    const path = new URL(request.url ?? '/', 'http://page').pathname;
    if (path.startsWith('/api/')) {
      this.api(request, response);
      return;
    }
    const body = this.#files.get(path === '/' ? '/index.html' : path);
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    const asset = { path, bytes: body.length };
    this.requests.push(asset);
    if ((await this.gate(asset)) === false) {
      response.writeHead(503).end();
      return;
    }
    const type = types[path.slice(path.lastIndexOf('.') + 1)] ?? 'text/html';
    // 每次都重新请求，判题才看得到它
    response
      .writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' })
      .end(body);
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => {
      this.#server.once('error', (error) =>
        environmentProblem(`页面服务没有启动起来：${error.message}`),
      );
      this.#server.listen(0, '127.0.0.1', resolve);
    });
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/`;
  }

  async close() {
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }
}
