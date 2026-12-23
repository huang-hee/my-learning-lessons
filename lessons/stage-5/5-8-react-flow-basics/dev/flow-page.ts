// 判题用的画布操作：打开读者的页面，用真实的鼠标和键盘操作画布，再从页面上读结果。5.9 的判题也用这一份。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SourceMap, type SourceMapPayload } from 'node:module';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { openBrowser, type Box, type Browser, type Page, type Point } from './browser.ts';
import { installRenderCounter, type RenderReport } from './renders.ts';
import { bundle, serve } from './serve.ts';

export { PageBuildError } from './serve.ts';
export type { Point } from './browser.ts';
export type CanvasNode = {
  id: string;
  x: number;
  y: number;
  selected: boolean;
  visible: boolean;
  text: string;
};

declare global {
  var __hidden: number;
}

/** 三段说明：发生了什么、期望、实际，最后可以带一句去哪里看 */
export class Failure extends Error {
  constructor(action: string, expected: string, actual: string, hint = '') {
    super(`发生了什么：${action}\n期望：${expected}\n实际：${actual}${hint ? `\n${hint}` : ''}`);
    this.name = '没有满足要求';
    this.stack = this.message;
  }
}

function show(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? '没有值';
}

export class Lesson {
  readonly #target: string;
  readonly #browser: Browser;
  readonly #files: ReadonlyMap<string, string | Uint8Array>;
  readonly #server: Awaited<ReturnType<typeof serve>>;
  readonly #maps = new Map<string, { map: SourceMap; starts: number[] }>();

  private constructor(
    target: string,
    browser: Browser,
    files: ReadonlyMap<string, string | Uint8Array>,
    server: Awaited<ReturnType<typeof serve>>,
  ) {
    this.#target = target;
    this.#browser = browser;
    this.#files = files;
    this.#server = server;
  }

  static async open(target: string): Promise<Lesson> {
    const files = await bundle(target);
    const server = await serve(files);
    return new Lesson(target, await openBrowser(), files, server);
  }

  async close() {
    await this.#browser.close();
    await this.#server.close();
  }

  /** 读者代码里 name 定义在哪个文件的哪一行，找不到就返回空字符串 */
  where(...names: string[]): string {
    const root = join(this.#target, 'src');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .toSorted();
    for (const name of names) {
      // 对象里的 name: (…)、方法 name(…) {，或者 const、function 声明；只是调用的不算
      const definition = new RegExp(
        `(?:^|[\\s{,])(?:${name}\\s*:\\s*(?:async\\s*)?\\(|(?:const|function|let)\\s+${name}\\b)|^\\s*(?:async\\s+)?${name}\\s*\\([^)]*\\)[^;(]*\\{$`,
      );
      for (const file of files) {
        const lines = readFileSync(join(root, file), 'utf8').split('\n');
        const index = lines.findIndex(
          (line) =>
            definition.test(line) &&
            // 类型里的 name: (…) => 返回类型; 也不算
            !/=>\s*void|^\s*\w+: .*=>[^{(]*;\s*$|^\s*(?:\/\/|\*|type |import )/.test(line),
        );
        if (index >= 0) return `去看：src/${file} 第 ${index + 1} 行的 ${name}`;
      }
    }
    return '';
  }

  /** 把页面里的异常对回读者的源码 */
  #translate(problem: string): string {
    const [message] = problem.split('\n');
    for (const [, file, line, column] of problem.matchAll(
      /\/(assets\/[^\s:)]+\.js):(\d+):(\d+)/g,
    )) {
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
    return message!.slice(0, 300);
  }

  /** 打包后的一个位置在读者的哪个文件哪一行，不是读者的代码就返回空 */
  #place(url: string, offset: number): string | undefined {
    const path = new URL(url).pathname;
    const map = this.#files.get(`${path}.map`);
    if (map === undefined) return undefined;
    let known = this.#maps.get(path);
    if (!known) {
      const code = String(this.#files.get(path));
      const starts = [0];
      for (let at = code.indexOf('\n'); at >= 0; at = code.indexOf('\n', at + 1))
        starts.push(at + 1);
      known = { map: new SourceMap(JSON.parse(String(map)) as SourceMapPayload), starts };
      this.#maps.set(path, known);
    }
    let line = 0;
    for (let high = known.starts.length; high - line > 1;) {
      const middle = (line + high) >> 1;
      if (known.starts[middle]! <= offset) line = middle;
      else high = middle;
    }
    const entry = known.map.findEntry(line, offset - known.starts[line]!);
    if (!('originalSource' in entry) || entry.originalSource.includes('node_modules'))
      return undefined;
    const at = entry.originalSource.lastIndexOf('/src/');
    // 库自己带的源码映射里也有 src 目录，只认读者目录下真有的文件
    const file = entry.originalSource.slice(at + 1);
    if (at < 0 || !existsSync(join(this.#target, file))) return undefined;
    return `${file} 第 ${entry.originalLine + 1} 行`;
  }

  async page(size = { width: 1280, height: 900 }): Promise<FlowPage> {
    const page = await this.#browser.newPage(size);
    await page.beforeLoad(`(${installRenderCounter.toString()})()`);
    await page.goto(this.#server.url);
    const flow = new FlowPage(
      page,
      (problem) => this.#translate(problem),
      (url, offset) => this.#place(url, offset),
    );
    await flow.waitUntilReady();
    return flow;
  }
}

export class FlowPage {
  readonly page: Page;
  readonly #translate: (problem: string) => string;
  readonly #place: (url: string, offset: number) => string | undefined;
  #covered = false;

  constructor(
    page: Page,
    translate: (problem: string) => string = (problem) => problem,
    place: (url: string, offset: number) => string | undefined = () => undefined,
  ) {
    this.page = page;
    this.#translate = translate;
    this.#place = place;
  }

  close() {
    return this.page.close();
  }

  /** 重新打开页面，回到最初的样子 */
  async restart() {
    await this.page.goto(await this.page.run(() => location.href));
    await this.waitUntilReady();
  }

  /** 页面里没有接住的异常。画布的开发提醒（以 [React Flow] 开头）不算异常 */
  exceptions(): string[] {
    return this.page.problems
      .filter((problem) => /^(?:Uncaught |\w*Error\b)/.test(problem))
      .map((problem) => this.#translate(problem));
  }

  async waitUntilReady() {
    const drawn = await this.page.until(
      () => document.querySelectorAll('.react-flow__node').length > 0,
      [],
    );
    const [exception] = this.exceptions();
    if (!drawn)
      throw new Failure(
        '打开页面。',
        '画布上有节点',
        exception ? `页面抛出了异常：${exception}` : '画布上一个节点也没有',
      );
    await this.page.until(
      () =>
        [...document.querySelectorAll<HTMLElement>('.react-flow__node')].every(
          (node) => node.style.visibility === 'visible',
        ),
      [],
      Boolean,
      2000,
    );
    await this.page.settle();
  }

  /** 等到 read 的结果和 expected 一样。半秒没有变化就不再等，按三段说明报告最后一次的结果 */
  async expect<T>(
    action: string,
    read: () => Promise<T>,
    expected: T,
    { said = show, hint = '' }: { said?: (value: T) => string; hint?: string } = {},
  ) {
    const end = Date.now() + 1500;
    let actual = await read();
    let changedAt = Date.now();
    let frames = 0;
    while (!isDeepStrictEqual(actual, expected) && Date.now() < end) {
      // 电脑慢的时候半秒画不了几帧，所以帧数也要够
      if (Date.now() - changedAt > 500 && frames >= 10) break;
      await this.page.settle();
      frames++;
      const next = await read();
      if (isDeepStrictEqual(next, actual)) continue;
      actual = next;
      changedAt = Date.now();
      frames = 0;
    }
    if (!isDeepStrictEqual(actual, expected))
      throw new Failure(action, said(expected), this.#withException(said(actual)), hint);
  }

  fail(action: string, expected: string, actual: string, hint = ''): never {
    throw new Failure(action, expected, this.#withException(actual), hint);
  }

  #withException(actual: string) {
    const [exception] = this.exceptions();
    return exception ? `${actual}。页面还抛出了异常：${exception}` : actual;
  }

  // ---- 读页面 ----

  nodes(): Promise<CanvasNode[]> {
    return this.page.run(() =>
      [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((node) => {
        const [x, y] = /translate\((-?[\d.e-]+)px, ?(-?[\d.e-]+)px\)/
          .exec(node.style.transform)!
          .slice(1)
          .map(Number);
        return {
          id: node.dataset['id']!,
          x: Math.round(x! * 100) / 100,
          y: Math.round(y! * 100) / 100,
          selected: node.classList.contains('selected'),
          visible: getComputedStyle(node).visibility === 'visible',
          text: node.innerText,
        };
      }),
    );
  }

  async node(id: string): Promise<CanvasNode> {
    const nodes = await this.nodes();
    const found = nodes.find((node) => node.id === id);
    if (!found)
      this.fail(
        `在画布上找节点 ${id}。`,
        `画布上有节点 ${id}`,
        `画布上的节点是 ${nodes.map((node) => node.id).join('、') || '空的'}`,
      );
    return found;
  }

  /** 画布上每个节点的位置，写成「id (x, y)」 */
  async positions(): Promise<string[]> {
    return (await this.nodes())
      .map(({ id, x, y }) => `${id} (${Math.round(x)}, ${Math.round(y)})`)
      .toSorted();
  }

  async selected(): Promise<string[]> {
    return (await this.nodes())
      .filter((node) => node.selected)
      .map((node) => node.id)
      .toSorted();
  }

  /** 画出来的连线条数 */
  drawnEdges(): Promise<number> {
    return this.page.run(
      () =>
        [
          ...document.querySelectorAll<SVGPathElement>(
            '.react-flow__edge path.react-flow__edge-path',
          ),
        ].filter((path) => path.getTotalLength() > 0).length,
    );
  }

  viewport(): Promise<{ x: number; y: number; zoom: number }> {
    return this.page.run(() => {
      const matrix = new DOMMatrix(
        getComputedStyle(document.querySelector('.react-flow__viewport')!).transform,
      );
      return { x: matrix.e, y: matrix.f, zoom: matrix.a };
    });
  }

  box(selector: string): Promise<Box | null> {
    return this.page.run((query: string) => {
      const box = document.querySelector(query)?.getBoundingClientRect();
      return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
    }, selector);
  }

  /** 找到以后把元素滚进可视范围，返回它的中心点 */
  async center(selector: string, name: string): Promise<Point> {
    const point = await this.page.run((query: string) => {
      const element = document.querySelector(query);
      element?.scrollIntoView({ block: 'nearest' });
      const box = element?.getBoundingClientRect();
      return box && box.width > 0 ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    }, selector);
    if (!point) this.fail(`在页面上找${name}。`, `有${name}`, '没有找到');
    return point;
  }

  // ---- 操作页面 ----

  nodeCenter(id: string) {
    return this.center(`.react-flow__node[data-id="${id}"]`, `节点 ${id}`);
  }

  async clickNode(id: string) {
    await this.page.click(await this.nodeCenter(id));
  }

  /** 按住节点拖 (dx, dy)。第一下只移 2 像素，越过拖动阈值 */
  async dragBy(from: Point, dx: number, dy: number, { hold = false } = {}) {
    await this.page.move(from);
    await this.page.down(from);
    await this.page.move({ x: from.x + 2, y: from.y });
    const to = { x: from.x + 2 + dx, y: from.y + dy };
    for (let step = 1; step <= 4; step++)
      await this.page.move({ x: from.x + 2 + (dx * step) / 4, y: from.y + (dy * step) / 4 });
    if (!hold) await this.page.up(to);
    await this.page.settle();
    return to;
  }

  async dragNode(id: string, dx: number, dy: number, options?: { hold?: boolean }) {
    return this.dragBy(await this.nodeCenter(id), dx, dy, options);
  }

  /** 画布左上角往里 (x, y) 像素的点 */
  async canvasPoint(x: number, y: number): Promise<Point> {
    const box = (await this.box('.react-flow__pane'))!;
    return { x: box.x + x, y: box.y + y };
  }

  /** 按住 Shift 从 from 拖到 to 画一个选框，两个点都从画布左上角算起 */
  async selectArea(from: Point, to: Point) {
    await this.page.keyDown('Shift');
    await this.page.drag(
      await this.canvasPoint(from.x, from.y),
      await this.canvasPoint(to.x, to.y),
    );
    await this.page.keyUp('Shift');
    await this.page.settle();
  }

  handle(node: string, kind: 'source' | 'target', id?: string) {
    const selector = `.react-flow__handle.${kind}[data-nodeid="${node}"]${
      id === undefined ? '' : `[data-handleid="${id}"]`
    }`;
    return this.center(
      selector,
      `节点 ${node} 的${kind === 'source' ? '输出' : '输入'}端口${id === undefined ? '' : ` ${id}`}`,
    );
  }

  /** 从一个端口拖线到另一个端口 */
  async connect(
    source: string,
    target: string,
    { from, to, hold = false }: { from?: string; to?: string; hold?: boolean } = {},
  ) {
    await this.page.drag(
      await this.handle(source, 'source', from),
      await this.handle(target, 'target', to),
      { hold },
    );
  }

  /** 点一条连线的中点。index 是它在画布上的次序 */
  async clickEdge(index = 0) {
    const point = await this.page.run((at: number) => {
      const path = document.querySelectorAll<SVGPathElement>(
        '.react-flow__edge path.react-flow__edge-path',
      )[at];
      if (!path) return null;
      const middle = path.getPointAtLength(path.getTotalLength() / 2);
      const { x, y } = middle.matrixTransform(path.getScreenCTM()!);
      return { x, y };
    }, index);
    if (!point) this.fail('在画布上找连线。', '画布上画着连线', '一条也没有');
    await this.page.click(point);
  }

  /** 按可访问名称点按钮 */
  async clickButton(name: string) {
    const found = await this.page.run((label: string) => {
      const buttons = [...document.querySelectorAll('button')];
      const button = buttons.find(
        (item) => (item.getAttribute('aria-label') ?? item.textContent).trim() === label,
      );
      button?.scrollIntoView({ block: 'nearest' });
      const box = button?.getBoundingClientRect();
      return button && box
        ? { x: box.x + box.width / 2, y: box.y + box.height / 2, disabled: button.disabled }
        : null;
    }, name);
    if (!found) this.fail(`点「${name}」按钮。`, `页面上有「${name}」按钮`, '没有找到');
    if (found.disabled) this.fail(`点「${name}」按钮。`, `「${name}」可以点`, '按钮是禁用的');
    await this.page.click(found);
  }

  buttonDisabled(name: string): Promise<boolean | null> {
    return this.page.run(
      (label: string) =>
        [...document.querySelectorAll('button')].find(
          (item) => (item.getAttribute('aria-label') ?? item.textContent).trim() === label,
        )?.disabled ?? null,
      name,
    );
  }

  /** 从现在起，数已经画出来的节点被画布藏起来多少次 */
  watchHidden() {
    return this.page.run(() => {
      globalThis.__hidden = 0;
      new MutationObserver((records) => {
        for (const { target } of records)
          if (target instanceof HTMLElement && target.style.visibility === 'hidden')
            globalThis.__hidden++;
      }).observe(document.querySelector('.react-flow__nodes')!, {
        subtree: true,
        attributeFilter: ['style'],
      });
    });
  }

  hiddenTimes(): Promise<number> {
    return this.page.run(() => globalThis.__hidden);
  }

  /** 像页面里有代码调用 useReactFlow().addEdges 那样加一条连线 */
  async addEdgeByCode(edge: { id: string; type?: string }) {
    await this.page.run((added: { id: string }) => {
      __renders.queues().edgeQueue.push((edges) => [...edges, added]);
    }, edge);
    await this.page.settle();
  }

  /** 像页面里有代码调用 useReactFlow().updateEdge 那样改一条连线 */
  async updateEdgeByCode(id: string, change: object) {
    await this.page.run(
      (edgeId: string, fields: object) => {
        __renders
          .queues()
          .edgeQueue.push((edges) =>
            edges.map((edge) => (edge.id === edgeId ? { ...edge, ...fields } : edge)),
          );
      },
      id,
      change,
    );
    await this.page.settle();
  }

  /** 像页面里有代码调用 useReactFlow().setNodes 那样，从列表里去掉一个节点 */
  async removeNodeByCode(id: string) {
    await this.page.run((removed: string) => {
      __renders.queues().nodeQueue.push((nodes) => nodes.filter((node) => node.id !== removed));
    }, id);
    await this.page.settle();
  }

  /** 像页面里有代码调用 useReactFlow().updateNode 那样改一个节点。change 是 JSON，这样能写 1e999 */
  async updateNodeByCode(id: string, change: string) {
    await this.page.run(
      (nodeId: string, json: string) => {
        const fields = JSON.parse(json) as object;
        __renders
          .queues()
          .nodeQueue.push((nodes) =>
            nodes.map((node) => (node.id === nodeId ? { ...node, ...fields } : node)),
          );
      },
      id,
      change,
    );
    await this.page.settle();
  }

  /**
   * 做一件事，数读者代码里每一段执行了多少次。次数由浏览器记，和电脑快慢无关。
   * 第一次调用会重新加载页面
   */
  async countRuns(action: () => Promise<void>): Promise<{ place: string; times: number }[]> {
    type Range = { startOffset: number; endOffset: number; count: number };
    type Script = { url: string; functions: { ranges: Range[] }[] };
    // 已经编译过的函数数不全：先打开计数，再重新加载页面，之后一直开着
    if (!this.#covered) {
      await this.page.send('Profiler.enable');
      await this.page.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
      this.#covered = true;
      await this.restart();
    }
    // 取一次就从零重新数
    await this.page.send('Profiler.takePreciseCoverage');
    await action();
    const { result } = await this.page.send<{ result: Script[] }>('Profiler.takePreciseCoverage');
    return result
      .filter(({ url }) => url.includes('/assets/'))
      .flatMap(({ url, functions }) =>
        functions
          .flatMap(({ ranges }) => ranges)
          .filter(({ count }) => count > 0)
          .map(({ startOffset, count }) => ({
            place: this.#place(url, startOffset),
            times: count,
          })),
      )
      .filter((run): run is { place: string; times: number } => run.place !== undefined);
  }

  startCounting() {
    return this.page.run(() => __renders.start());
  }

  stopCounting(): Promise<RenderReport> {
    return this.page.run(() => __renders.stop());
  }
}
