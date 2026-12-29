// 判题用的页面和服务端。服务端照着录好的运行回答，什么时候发哪个事件由判题决定。
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { SourceMap, type SourceMapPayload } from 'node:module';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
  environmentProblem,
  openBrowser,
  type Browser,
} from '../../5-8-react-flow-basics/dev/browser.ts';
import { FlowPage } from '../../5-8-react-flow-basics/dev/flow-page.ts';
import { bundle } from '../../5-8-react-flow-basics/dev/serve.ts';
import type { FlowDocument } from '../solution/src/shared/document.ts';
import type { Run, RunEvent } from '../solution/src/shared/contract.ts';
import type { Recorded } from './recorded.ts';

type Files = ReadonlyMap<string, string | Uint8Array>;
type Stream = { path: string; response: ServerResponse };

// #region where
/** 读者代码里一个函数定义在哪一行，找不到就返回空字符串。写成「文件 名字」，几个里取第一个找到的 */
export function where(target: string, ...places: string[]): string {
  for (const place of places) {
    const [file = '', name = ''] = place.split(' ');
    const path = join(target, 'src', file);
    if (!existsSync(path)) continue;
    const definition = new RegExp(`(?:const|function|let)\\s+${name}\\b`);
    const index = readFileSync(path, 'utf8')
      .split('\n')
      .findIndex((line) => definition.test(line));
    if (index >= 0) return `去看：src/${file} 第 ${index + 1} 行的 ${name}`;
  }
  return '';
}
// #endregion where

/** 假的服务端：接口和 src/server/app.ts 一样，内容由判题给 */
export class Backend {
  readonly versions: FlowDocument[] = [];
  readonly runs = new Map<string, Run>();
  readonly #events = new Map<string, RunEvent[]>();
  readonly #logs = new Map<string, string[]>();
  readonly #streams = new Set<Stream>();
  /** 收到过的请求，如 GET /api/runs/run_0001 */
  readonly requests: string[] = [];
  /** 关于运行的接口一律回答 503。事件接口收到 503，浏览器不会再自己重连 */
  down = false;
  /** 被 503 挡回去的请求 */
  readonly refusals: string[] = [];
  /** 每次被挡回去以后，隔了多少毫秒页面又来取快照 */
  readonly waits: { refused: string; after: number }[] = [];
  #refusal: { path: string; at: number } | undefined;
  /** 点「运行」时，页面要用第几版定义 */
  readonly started: number[] = [];
  /** 扣着不回答的运行，和放行用的函数。latest 是最新的定义 */
  readonly #held = new Map<string, (() => void)[]>();
  readonly #server: Server;

  private constructor(files: Files) {
    this.#server = createServer((request, response) => this.#answer(files, request, response));
  }

  static async open(files: Files): Promise<Backend> {
    const backend = new Backend(files);
    await new Promise<void>((resolve) => {
      backend.#server.once('error', (error) =>
        environmentProblem(`页面服务没有启动起来：${error.message}`),
      );
      backend.#server.listen(0, '127.0.0.1', resolve);
    });
    return backend;
  }

  get url() {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/`;
  }

  close() {
    return new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }

  // ---- 判题决定服务端发生了什么 ----

  /** 服务端存着这次运行，做到第 seq 个事件 */
  save({ events, runs }: Recorded, seq: number) {
    const run = runs[seq]!;
    this.runs.set(run.id, run);
    this.#events.set(run.id, events.slice(0, seq));
  }

  /** 做到第 seq 个事件，新的事件都发出去。to 是真正发出去的那几个，不写就是全部新的 */
  advance(recorded: Recorded, seq: number, sent?: number[]) {
    const id = recorded.runs[seq]!.id;
    const before = this.#events.get(id)?.length ?? 0;
    this.save(recorded, seq);
    const numbers = sent ?? Array.from({ length: seq - before }, (_, index) => before + index + 1);
    for (const number of numbers)
      this.#send(`/api/runs/${id}/events`, number, recorded.events[number - 1]);
    if (runEnded(this.runs.get(id)!)) this.cut(`/api/runs/${id}/events`, true);
  }

  log(runId: string, nodeId: string, lines: string[]) {
    const path = `/api/runs/${runId}/log/${nodeId}`;
    const all = this.#logs.get(path) ?? [];
    this.#logs.set(path, [...all, ...lines]);
    lines.forEach((text, index) => {
      const id = all.length + index + 1;
      this.#send(path, id, { id, text });
    });
  }

  #send(path: string, id: number, data: unknown) {
    for (const stream of this.#streams)
      if (stream.path === path)
        stream.response.write(`id: ${id}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  /** 断开连接。politely 是正常结束，否则像断网一样 */
  cut(path: string, politely = false) {
    for (const stream of this.#streams) {
      if (stream.path !== path) continue;
      this.#streams.delete(stream);
      if (politely) stream.response.end();
      else stream.response.destroy();
    }
  }

  /** 服务重启，存在内存里的这次运行没有了 */
  lose(id: string) {
    this.runs.delete(id);
    this.cut(`/api/runs/${id}/events`);
  }

  /** 从现在起，取这次运行的快照要一直等，等到 release。写 latest 就是取最新的定义要等 */
  hold(id: string) {
    this.#held.set(id, []);
  }

  release(id: string) {
    for (const answer of this.#held.get(id) ?? []) answer();
    this.#held.delete(id);
  }

  /** 现在连着的连接 */
  connected(): string[] {
    return [...this.#streams].map((stream) => stream.path).toSorted();
  }

  // ---- 回答请求 ----

  #answer(files: Files, request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://page');
    const path = decodeURIComponent(url.pathname);
    if (!path.startsWith('/api/')) return sendFile(files, path, response);
    this.requests.push(`${request.method} ${path}`);
    const json = (body: unknown, status = 200) =>
      response
        .writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
        .end(JSON.stringify(body));

    const version = /^\/api\/flows\/[^/]+\/versions(?:\/(\d+))?$/.exec(path);
    if (version) {
      const number = Number(version[1] ?? this.versions.length);
      const graph = this.versions[number - 1];
      const waiting = version[1] === undefined ? this.#held.get('latest') : undefined;
      const answer = () => json({ workflow_id: 'travel-check', version: number, graph });
      if (graph) return waiting ? void waiting.push(answer) : answer();
    }
    if (/^\/api\/flows\/[^/]+\/runs$/.test(path)) {
      if (request.method === 'GET') return json([...this.runs.values()].toReversed());
      let body = '';
      request.on('data', (chunk) => (body += String(chunk)));
      request.on('end', () => {
        this.started.push((JSON.parse(body) as { version: number }).version);
        json([...this.runs.values()][0]);
      });
      return;
    }

    const [, id = '', rest = ''] = /^\/api\/runs\/([^/]+)(.*)$/.exec(path) ?? [];
    if (id && rest === '' && this.#refusal) {
      const { path: refused, at } = this.#refusal;
      this.waits.push({ refused, after: performance.now() - at });
      this.#refusal = undefined;
    }
    if (id && this.down) {
      this.refusals.push(path);
      this.#refusal = { path, at: performance.now() };
      return json({ message: '服务正在重启' }, 503);
    }
    const run = this.runs.get(id);
    const held = this.#held.get(id);
    if (run && rest === '') return held ? void held.push(() => json(run)) : json(run);
    if (run && (rest === '/events' || rest.startsWith('/log/')))
      return this.#stream(run, path, url, request, response);
    return json({ message: '判题的服务端没有准备这个接口', problems: [] }, 404);
  }

  #stream(run: Run, path: string, url: URL, request: IncomingMessage, response: ServerResponse) {
    const cursor = Number(request.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0);
    const events = path.endsWith('/events')
      ? this.#events.get(run.id)!.map((data) => ({ id: data.seq, data }))
      : (this.#logs.get(path) ?? []).map((text, index) => ({
          id: index + 1,
          data: { id: index + 1, text },
        }));
    const missed = events.filter(({ id }) => id > cursor);
    if (runEnded(run) && missed.length === 0) {
      response.writeHead(204).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    response.write('retry: 50\n\n');
    for (const { id, data } of missed)
      response.write(`id: ${id}\ndata: ${JSON.stringify(data)}\n\n`);
    if (runEnded(run)) {
      response.end();
      return;
    }
    const stream = { path, response };
    this.#streams.add(stream);
    response.on('close', () => this.#streams.delete(stream));
  }
}

const runEnded = ({ status }: Run) => ['completed', 'failed', 'cancelled'].includes(status);

function sendFile(files: Files, path: string, response: ServerResponse) {
  const types: Record<string, string> = {
    html: 'text/html',
    js: 'text/javascript',
    css: 'text/css',
  };
  const name = path === '/' ? '/index.html' : path;
  const body = files.get(name);
  if (body === undefined) {
    response.writeHead(404).end();
    return;
  }
  const type = types[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
  response.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(body);
}

// #region card-counter
type Fiber = {
  tag: number;
  flags: number;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
  memoizedProps: Record<string, unknown> | null;
};
declare global {
  var __cards: { counts: Record<string, number> };
}

/**
 * 数每张卡片里的组件重新渲染了几次，卡片里面的小组件也算。
 * 冒充 React DevTools 接收每次提交。在页面脚本之前运行，只能引用函数自己里面的东西
 */
function countCards() {
  globalThis.__cards = { counts: {} };
  const visit = (next: Fiber, before: Fiber | null, card: string | undefined) => {
    const HOST = 5;
    const name = next.memoizedProps?.['className'];
    if (
      next.tag === HOST &&
      typeof name === 'string' &&
      name.split(' ').includes('react-flow__node')
    )
      card = String(next.memoizedProps!['data-id']);
    // 函数组件、forwardRef、memo、简单 memo。端口是画布的组件，换视口时画布自己会更新它
    const isComponent = [0, 11, 14, 15].includes(next.tag);
    if (card !== undefined && isComponent && (before === null || next.flags & 1))
      globalThis.__cards.counts[card] = (globalThis.__cards.counts[card] ?? 0) + 1;
    if (before !== null && next.child === before.child) return;
    for (let child = next.child; child; child = child.sibling)
      visit(child, before === null ? null : child.alternate, card);
  };
  Object.defineProperty(globalThis, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
    value: {
      supportsFiber: true,
      renderers: new Map(),
      checkDCE() {},
      inject: () => 1,
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onCommitFiberRoot(_id: number, root: { current: Fiber }) {
        if (root.current.alternate) visit(root.current, root.current.alternate, undefined);
      },
    },
  });
}
// #endregion card-counter

/** 一条要求用的页面和它的服务端 */
export class RunPage {
  readonly flow: FlowPage;
  readonly backend: Backend;

  constructor(flow: FlowPage, backend: Backend) {
    this.flow = flow;
    this.backend = backend;
  }

  async close() {
    await this.flow.close();
    await this.backend.close();
  }

  /** 打开一次运行的页面 */
  async visit(runId?: string) {
    await this.flow.page.goto(`${this.backend.url}${runId ? `?run=${runId}` : ''}`);
    await this.flow.waitUntilReady();
  }

  /** 每张卡片上的文字，按编号排 */
  async cards(): Promise<Record<string, string>> {
    const nodes = await this.flow.nodes();
    return Object.fromEntries(nodes.map(({ id, text }) => [id, text.replaceAll(/\s+/g, ' ')]));
  }

  /** 等到事件的连接接上，判题再发新的事件 */
  async connected(runId: string) {
    const path = `/api/runs/${runId}/events`;
    const end = Date.now() + 5000;
    while (!this.backend.connected().includes(path)) {
      if (Date.now() > end)
        this.flow.fail(
          `打开 ${runId}，它还没有结束。`,
          '页面连上事件接口，接收后面的事件',
          `页面发过的请求是 ${this.backend.requests.join('；') || '空的'}`,
        );
      await this.flow.page.settle();
    }
  }

  /** 做一件事，等到有请求被 503 挡回去。写了 path 就等这一个 */
  async refused(act: () => unknown, path?: string) {
    const before = this.backend.refusals.length;
    await act();
    const end = Date.now() + 5000;
    const came = () =>
      this.backend.refusals.slice(before).some((item) => path === undefined || item === path);
    while (!came() && Date.now() < end) await this.flow.page.settle();
    await this.flow.page.settle();
  }

  /** 做一件事，等到页面又发出这个请求，最多等 5 秒 */
  async requested(act: () => unknown, request: string) {
    const before = this.backend.requests.length;
    await act();
    const end = Date.now() + 5000;
    while (!this.backend.requests.includes(request, before) && Date.now() < end)
      await this.flow.page.settle();
    await this.flow.page.settle();
  }

  /** 页面底下读屏软件会读的话 */
  message(): Promise<string> {
    return this.flow.page.run(() => document.querySelector('[role="status"]')?.textContent ?? '');
  }

  /** 「运行记录」里有没有这一次 */
  recorded(runId: string): Promise<boolean> {
    return this.flow.page.run(
      (id: string) =>
        [...document.querySelectorAll('button')].some((item) => item.textContent.startsWith(id)),
      runId,
    );
  }

  /** 像点浏览器的后退一样，换到另一个地址 */
  address(search: string) {
    return this.flow.page.run((next: string) => {
      history.pushState(null, '', next);
      dispatchEvent(new PopStateEvent('popstate'));
    }, search);
  }

  /** 页面右上角的运行状态 */
  summary(): Promise<string> {
    return this.flow.page.run(
      () => document.querySelector<HTMLElement>('[aria-label="运行状态"]')?.innerText ?? '',
    );
  }

  /** 在「运行记录」里点一次运行 */
  async choose(runId: string) {
    const point = await this.flow.page.until(
      (id: string) => {
        const buttons = [...document.querySelectorAll('button')];
        const button = buttons.find((item) => item.textContent.startsWith(id));
        button?.scrollIntoView({ block: 'nearest' });
        const box = button?.getBoundingClientRect();
        return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
      },
      [runId],
    );
    if (!point) this.flow.fail(`在「运行记录」里找 ${runId}。`, '有这一次运行', '没有找到');
    await this.flow.page.click(point);
  }

  resetCounts() {
    return this.flow.page.run(() => void (globalThis.__cards.counts = {}));
  }

  counts(): Promise<Record<string, number>> {
    return this.flow.page.run(() => globalThis.__cards.counts);
  }
}

export class RunLesson {
  readonly target: string;
  readonly #files: Files;
  readonly #browser: Browser;

  private constructor(target: string, files: Files, browser: Browser) {
    this.target = target;
    this.#files = files;
    this.#browser = browser;
  }

  static async open(target: string): Promise<RunLesson> {
    return new RunLesson(target, await bundle(target), await openBrowser());
  }

  close() {
    return this.#browser.close();
  }

  async page(size = { width: 1440, height: 1000 }): Promise<RunPage> {
    const backend = await Backend.open(this.#files);
    const page = await this.#browser.newPage(size);
    await page.beforeLoad(`(${countCards.toString()})()`);
    const flow = new FlowPage(page, (problem) => this.#translate(problem));
    return new RunPage(flow, backend);
  }

  /** 把页面里的异常对回读者的源码 */
  #translate(problem: string): string {
    const message = problem.split('\n')[0]!.slice(0, 300);
    const places = problem.matchAll(/\/(assets\/[^\s:)]+\.js):(\d+):(\d+)/g);
    for (const [, file, line, column] of places) {
      const map = this.#files.get(`/${file}.map`);
      if (map === undefined) continue;
      const entry = new SourceMap(JSON.parse(String(map)) as SourceMapPayload).findEntry(
        Number(line) - 1,
        Number(column) - 1,
      );
      if (!('originalSource' in entry) || entry.originalSource.includes('node_modules')) continue;
      const source = entry.originalSource.slice(entry.originalSource.lastIndexOf('/src/') + 1);
      return `${message}（${source} 第 ${entry.originalLine + 1} 行）`;
    }
    return message;
  }
}
