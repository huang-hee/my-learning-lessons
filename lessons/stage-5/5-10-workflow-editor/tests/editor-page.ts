// 判题用的编辑器操作：准备服务端的内容和草稿，拨快页面的时钟，收发剪贴板事件。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FlowPage, type Lesson, type Point } from '../../5-8-react-flow-basics/dev/flow-page.ts';

/**
 * 读者代码里一个函数写在哪一行，找不到就返回空字符串。写成「文件 名字」，几个里取第一个找到的。
 * 保存和草稿用的几个名字别处也有（分支表单里也有 save），所以要写明文件
 */
export function where(target: string, ...places: string[]): string {
  for (const place of places) {
    const [file = '', name = ''] = place.split(' ');
    const path = join(target, 'src', file);
    if (!existsSync(path)) continue;
    // function、const 声明，或者对象里的 name: …、name(…) {。以分号结尾的是类型和调用
    const declared = new RegExp(
      `^\\s*(?:export\\s+)?(?:async\\s+)?(?:const|function|let)\\s+${name}\\b`,
    );
    const member = new RegExp(`^\\s*(?:async\\s+)?${name}\\s*[:(].*[^;]$`);
    const index = readFileSync(path, 'utf8')
      .split('\n')
      .findIndex((line) => declared.test(line) || member.test(line));
    if (index >= 0) return `去看：src/${file} 第 ${index + 1} 行的 ${name}`;
  }
  return '';
}

export type Ends = {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
};
export type FileNode = {
  id: string;
  kind: string;
  position: Point;
  params?: Record<string, unknown>;
  vendor?: string;
};
export type File = { version: number; nodes: FileNode[]; edges: (Ends & { id: string })[] };
type Stored = { revision: number; text: string };

const SERVER_AT = 'mll:5.10:server:travel-check';
/** 保存请求花的毫秒数，和 src/server.ts 里的一致 */
const LATENCY = 300;
export const DRAFT_KEY = 'workbench:draft:lin%40example.com/flow/travel-check';

declare global {
  var __time: { skip: (ms: number) => void };
  var __timers: { hold: 'none' | 'saves' | 'all'; waiting: (() => void)[] };
}

/** 在页面自己的脚本之前运行。只能引用函数自己里面的东西 */
function prepare(latency: number) {
  // 每条要求一个标签页。localStorage 是所有标签页共用的，换成各用各的
  Object.defineProperty(window, 'localStorage', { get: () => window.sessionStorage });

  // 页面里的时间走得慢 20 倍，电脑再忙，连着按几下键也不会被当成停顿。要停顿时用 skip
  let extra = 0;
  for (const clock of [Date, performance]) {
    const now = clock.now.bind(clock);
    const start = now();
    clock.now = () => start + (now() - start) / 20 + extra;
  }
  globalThis.__time = { skip: (ms) => void (extra += ms) };

  // 计时器可以扣着不响：只扣保存请求用的，或者连自动保存用的一起扣
  const later = window.setTimeout.bind(window);
  globalThis.__timers = { hold: 'none', waiting: [] };
  window.setTimeout = ((run: () => void, ms = 0, ...args: unknown[]) => {
    const { hold, waiting } = globalThis.__timers;
    if (hold === 'none' || (hold === 'saves' ? ms !== latency : ms < 200))
      return later(run, ms, ...args);
    waiting.push(run);
    return 0;
  }) as typeof window.setTimeout;
}

export class Editor {
  readonly flow: FlowPage;

  private constructor(flow: FlowPage) {
    this.flow = flow;
  }

  static async open(lesson: Lesson, file?: File): Promise<Editor> {
    const flow = await lesson.page({ width: 1440, height: 1000 });
    const editor = new Editor(flow);
    try {
      await flow.page.beforeLoad(`(${prepare.toString()})(${LATENCY})`);
      // 页面拦下来问「离开此网站？」时，替人点「离开」，不然重新打开会一直等着
      const { browser, sessionId } = flow.page;
      browser.on((message) => {
        if (message.method === 'Page.javascriptDialogOpening' && message.sessionId === sessionId)
          void flow.page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      });
      if (file) await editor.#store('sessionStorage', SERVER_AT, stored(1, file));
      await flow.restart();
    } catch (error) {
      await flow.close();
      throw error;
    }
    return editor;
  }

  #store(area: 'sessionStorage' | 'localStorage', key: string, value: string) {
    return this.flow.page.run(
      (where: 'sessionStorage' | 'localStorage', name: string, text: string) =>
        window[where].setItem(name, text),
      area,
      key,
      value,
    );
  }

  // ---- 服务端和草稿 ----

  /** 像别人在另一台电脑上保存过一样 */
  saveAsOther(revision: number, file: File) {
    return this.#store('localStorage', SERVER_AT, stored(revision, file));
  }

  async server(): Promise<{ revision: number; file: File } | null> {
    const text = await this.flow.page.run((key: string) => localStorage.getItem(key), SERVER_AT);
    if (text === null) return null;
    const { revision, text: file } = JSON.parse(text) as Stored;
    return { revision, file: JSON.parse(file) as File };
  }

  draft(): Promise<string | null> {
    return this.flow.page.run((key: string) => localStorage.getItem(key), DRAFT_KEY);
  }

  writeDraft(text: string) {
    return this.#store('localStorage', DRAFT_KEY, text);
  }

  removeDraft() {
    return this.flow.page.run((key: string) => localStorage.removeItem(key), DRAFT_KEY);
  }

  /** 本机存储里的所有内容 */
  everythingStored(): Promise<string[]> {
    return this.flow.page.run(() => Object.values({ ...localStorage }) as string[]);
  }

  holdTimers(hold: 'saves' | 'all') {
    return this.flow.page.run((which: 'saves' | 'all') => void (__timers.hold = which), hold);
  }

  /** 扣着的计时器有几个。只扣保存请求时，就是发出去几个请求 */
  heldTimers(): Promise<number> {
    return this.flow.page.run(() => __timers.waiting.length);
  }

  async releaseTimers() {
    await this.flow.page.run(() => {
      __timers.hold = 'none';
      for (const run of __timers.waiting.splice(0)) run();
    });
    await this.flow.page.settle();
  }

  /** 像切到别的标签页一样 */
  hide() {
    return this.flow.page.run(() => {
      const hidden = { visibilityState: 'hidden', hidden: true };
      for (const [name, value] of Object.entries(hidden))
        Object.defineProperty(document, name, { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      for (const name of Object.keys(hidden)) Reflect.deleteProperty(document, name);
    });
  }

  /** 从现在起什么都存不下来 */
  fillStorage() {
    return this.flow.page.run(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('空间满了', 'QuotaExceededError');
      };
    });
  }

  /** 要离开页面时，浏览器会不会拦下来问一句 */
  leaving(): Promise<boolean> {
    return this.flow.page.run(
      () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    );
  }

  /** 重新加载页面 */
  async reload() {
    await this.flow.restart();
  }

  // ---- 时间 ----

  /** 停手一会儿：拨快时钟，也真的等一下，用计时器写的也等得到 */
  async pause() {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await this.flow.page.run(() => __time.skip(5000));
  }

  // ---- 画布 ----

  title(id: string): Promise<Point> {
    return this.flow.center(`.react-flow__node[data-id="${id}"] h3`, `步骤 ${id} 的标题`);
  }

  async select(id: string, { add = false } = {}) {
    const point = await this.title(id);
    const key = process.platform === 'darwin' ? 'Meta' : 'Control';
    if (add) await this.flow.page.keyDown(key);
    await this.flow.page.click(point);
    if (add) await this.flow.page.keyUp(key);
  }

  /** 点画布左上角的空白处，取消选中 */
  async clickBlank() {
    const corner = await this.flow.page.run(() => {
      const { x, y } = document.querySelector('.react-flow__pane')!.getBoundingClientRect();
      return { x: x + 12, y: y + 12 };
    });
    await this.flow.page.click(corner);
    await this.flow.page.settle();
  }

  async drag(id: string, dx: number, dy: number, options?: { hold?: boolean }) {
    return this.flow.dragBy(await this.title(id), dx, dy, options);
  }

  async input(id: string, index = 0): Promise<Point> {
    const point = await this.flow.page.run(
      (node: string, at: number) => {
        const inputs = document.querySelectorAll(`.react-flow__node[data-id="${node}"] input`);
        const box = inputs[at]?.getBoundingClientRect();
        return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
      },
      id,
      index,
    );
    return point ?? this.flow.fail(`在步骤 ${id} 里找输入框。`, '有输入框', '没有找到');
  }

  /** 全选输入框里的内容，再输入 text */
  async retype(id: string, text: string, index = 0) {
    await this.flow.page.click(await this.input(id, index));
    await this.flow.page.run(() => (document.activeElement as HTMLInputElement).select());
    if (text === '') await this.flow.page.press('Backspace');
    else await this.flow.page.type(text);
  }

  /** 连着按几下，中间不等画面 */
  async pressQuickly(key: string, times: number) {
    for (let time = 0; time < times; time++) {
      await this.flow.page.keyDown(key);
      await this.flow.page.keyUp(key);
    }
    await this.flow.page.settle();
  }

  /** 连着打几个字，中间不等画面 */
  async typeQuickly(text: string) {
    for (const letter of text) await this.flow.page.send('Input.insertText', { text: letter });
    await this.flow.page.settle();
  }

  values(id: string): Promise<string[]> {
    return this.flow.page.run(
      (node: string) =>
        [
          ...document.querySelectorAll<HTMLInputElement>(
            `.react-flow__node[data-id="${node}"] input`,
          ),
        ].map((item) => item.value),
      id,
    );
  }

  /** 每张卡片在流程坐标里占的地方 */
  boxes(): Promise<{ id: string; x: number; y: number; width: number; height: number }[]> {
    return this.flow.page.run(() =>
      [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((node) => {
        const [x, y] = /translate\((-?[\d.e-]+)px, ?(-?[\d.e-]+)px\)/
          .exec(node.style.transform)!
          .slice(1)
          .map(Number);
        const { offsetWidth: width, offsetHeight: height } = node;
        return { id: node.dataset['id']!, x: x!, y: y!, width, height };
      }),
    );
  }

  /** 互相压住的卡片，写成「a 和 b」 */
  async overlaps(): Promise<string[]> {
    const boxes = await this.boxes();
    return boxes.flatMap((a, index) =>
      boxes
        .slice(index + 1)
        .filter(
          (b) =>
            a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height,
        )
        .map((b) => `${a.id} 和 ${b.id}`),
    );
  }

  /** 用脚本点按钮，不等鼠标移过去。鼠标还按着画布上的东西时，只能这样点 */
  async clickByCode(name: string) {
    await this.flow.page.run((label: string) => {
      [...document.querySelectorAll('button')]
        .find((button) => button.textContent.trim() === label)
        ?.click();
    }, name);
    await this.flow.page.settle();
  }

  text(selector: string): Promise<string> {
    return this.flow.page.run(
      (query: string) => document.querySelector(query)?.textContent ?? '',
      selector,
    );
  }

  saveState() {
    return this.text('[aria-label="保存状态"]');
  }

  /** 用脚本选中页面上的一段文字，画布的选中不变 */
  selectText(selector: string) {
    return this.flow.page.run((query: string) => {
      getSelection()?.selectAllChildren(document.querySelector(query)!);
    }, selector);
  }

  unselectText() {
    return this.flow.page.run(() => getSelection()?.removeAllRanges());
  }

  // ---- 剪贴板 ----

  /** 发一个 copy 或 cut 事件，返回写进剪贴板的文字；页面没有接手就返回 null */
  async clip(type: 'copy' | 'cut'): Promise<string | null> {
    const text = await this.flow.page.run((name: string) => {
      const clipboardData = new DataTransfer();
      const event = new ClipboardEvent(name, { clipboardData, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented ? clipboardData.getData('text/plain') : null;
    }, type);
    await this.flow.page.settle();
    return text;
  }

  /** 发一个 paste 事件，返回页面有没有接手 */
  async paste(text: string): Promise<boolean> {
    const taken = await this.flow.page.run((content: string) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', content);
      const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    }, text);
    await this.flow.page.settle();
    return taken;
  }
}

function stored(revision: number, file: File): string {
  return JSON.stringify({ revision, text: JSON.stringify(file) } satisfies Stored);
}

/** 写成「节点.端口 → 节点.端口」的一条连线 */
export function link(id: string, ends: string): Ends & { id: string } {
  const [from, to] = ends.split(' → ') as [string, string];
  const [source, sourceHandle] = from.split('.') as [string, string];
  const [target, targetHandle] = to.split('.') as [string, string];
  return { id, source, sourceHandle, target, targetHandle };
}

const params: Record<string, Record<string, unknown>> = {
  policy: { documentId: 'expense-policy' },
  region: { region: '全国' },
  amount: { limit: 650 },
  branch: {
    field: 'result',
    cases: [
      { id: 'c1', label: '超出上限' },
      { id: 'c2', label: '未超上限' },
    ],
  },
  draft: { title: '报销通知' },
};
export const step = (id: string, kind: string, x: number, y: number): FileNode => ({
  id,
  kind,
  position: { x, y },
  params: params[kind] ?? {},
});
