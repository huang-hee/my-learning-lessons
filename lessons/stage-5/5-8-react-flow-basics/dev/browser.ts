// 判题和测量脚本用的浏览器：启动本机已装的 Chrome 或 Edge（无界面、临时的用户目录），用调试协议发真实的鼠标和键盘事件。
// 不依赖 Playwright，也不下载浏览器。5.9 的判题也用这一份。
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
type Reply = { id?: number; result?: unknown; error?: { message: string } };
type EventMessage = { method: string; params: Record<string, unknown>; sessionId?: string };

/** 问题出在这台电脑上：整次判题没有结论，不算练习没有满足要求。 */
export function environmentProblem(problem: string): never {
  const file = process.env['MLL_JUDGE_ENVIRONMENT'];
  if (file) writeFileSync(file, problem);
  throw new Error(`${problem}\n期望：判题的环境正常\n实际：这不是练习代码的问题`);
}

function findBrowser(): string {
  const chosen = process.env['MLL_CHROME'];
  if (chosen) {
    if (existsSync(chosen)) return chosen;
    environmentProblem(`环境变量 MLL_CHROME 指的文件不存在：${chosen}`);
  }
  const programs = [
    process.env['PROGRAMFILES'],
    process.env['PROGRAMFILES(X86)'],
    process.env['LOCALAPPDATA'],
  ].flatMap((dir) =>
    dir
      ? [
          join(dir, 'Google/Chrome/Application/chrome.exe'),
          join(dir, 'Microsoft/Edge/Application/msedge.exe'),
        ]
      : [],
  );
  const candidates: Record<string, string[]> = {
    darwin: ['Google Chrome', 'Microsoft Edge', 'Chromium'].flatMap((name) => [
      `/Applications/${name}.app/Contents/MacOS/${name}`,
      `${process.env['HOME']}/Applications/${name}.app/Contents/MacOS/${name}`,
    ]),
    win32: programs,
    linux: [
      'google-chrome',
      'google-chrome-stable',
      'chromium',
      'chromium-browser',
      'microsoft-edge',
    ].flatMap((name) => [`/usr/bin/${name}`, `/usr/local/bin/${name}`, `/snap/bin/${name}`]),
  };
  const found = (candidates[process.platform] ?? []).find((path) => existsSync(path));
  return (
    found ??
    environmentProblem(
      '这节课的判题要用真实的浏览器，这台电脑上没有找到 Chrome 或 Edge。装好以后再判；装在别处时把可执行文件的路径写进环境变量 MLL_CHROME',
    )
  );
}

export class Browser {
  #process: ChildProcess;
  #input: Writable;
  #profile: string;
  #nextId = 1;
  #waiting = new Map<number, (reply: Reply) => void>();
  #listeners = new Set<(message: EventMessage) => void>();

  constructor(unlimitedFrames: boolean) {
    this.#profile = mkdtempSync(join(tmpdir(), 'mll-chrome-'));
    // 调试协议走管道，不占端口
    this.#process = spawn(
      findBrowser(),
      [
        '--headless=new',
        '--remote-debugging-pipe',
        `--user-data-dir=${this.#profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--no-pings',
        // 只访问本机的页面：不走代理，127.0.0.1 以外的域名一律解析失败
        '--no-proxy-server',
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
        // 画面有变化时，不等屏幕刷新就画下一帧
        ...(unlimitedFrames ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
        '--disable-extensions',
        '--mute-audio',
        '--hide-scrollbars',
        ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
    );
    this.#input = this.#process.stdio[3] as Writable;
    this.#input.on('error', () => {});
    let rest = '';
    const output = this.#process.stdio[4] as Readable;
    output.setEncoding('utf8');
    output.on('data', (chunk: string) => {
      const parts = (rest + chunk).split('\0');
      rest = parts.pop()!;
      for (const part of parts) this.#receive(JSON.parse(part) as Reply & EventMessage);
    });
    const failAll = () => {
      for (const resolve of this.#waiting.values())
        resolve({ error: { message: '浏览器已经退出' } });
      this.#waiting.clear();
    };
    this.#process.on('error', failAll);
    this.#process.on('exit', failAll);
  }

  #receive(message: Reply & EventMessage) {
    if (message.id === undefined) {
      for (const listener of this.#listeners) listener(message);
      return;
    }
    this.#waiting.get(message.id)?.(message);
    this.#waiting.delete(message.id);
  }

  async send<T>(
    method: string,
    params: object = {},
    sessionId?: string,
    limit = 20_000,
  ): Promise<T> {
    const id = this.#nextId++;
    const reply = await new Promise<Reply>((resolve) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        resolve({ error: { message: `${limit / 1000} 秒内没有回应` } });
      }, limit);
      this.#waiting.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      if (this.#process.exitCode !== null) {
        this.#waiting.get(id)!({ error: { message: '浏览器已经退出' } });
        return;
      }
      this.#input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
    if (reply.error) throw new BrowserError(`${method}：${reply.error.message}`);
    return reply.result as T;
  }

  on(listener: (message: EventMessage) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async ready(): Promise<this> {
    try {
      await this.send('Browser.getVersion', {}, undefined, 40_000);
    } catch (error) {
      await this.close();
      environmentProblem(`浏览器没有启动起来（${(error as Error).message}）`);
    }
    return this;
  }

  async newPage(size: { width: number; height: number }): Promise<Page> {
    const { targetId } = await this.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
      newWindow: true,
    });
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const page = new Page(this, targetId, sessionId);
    await page.prepare(size);
    return page;
  }

  async close() {
    if (this.#process.exitCode === null && this.#process.signalCode === null) {
      const exited = new Promise((resolve) => this.#process.once('exit', resolve));
      await Promise.race([this.send('Browser.close').catch(() => {}), exited]);
      const stop = setTimeout(() => this.#process.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(stop);
    }
    rmSync(this.#profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export class BrowserError extends Error {}

export type Modifier = 'Shift' | 'Control' | 'Alt' | 'Meta';
const modifierBits: Record<Modifier, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const keys: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  ' ': { code: 'Space', keyCode: 32, text: ' ' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  Shift: { code: 'ShiftLeft', keyCode: 16 },
  Control: { code: 'ControlLeft', keyCode: 17 },
  Alt: { code: 'AltLeft', keyCode: 18 },
  Meta: { code: 'MetaLeft', keyCode: 91 },
};

export class Page {
  /** 页面里没有被接住的异常和 console.error、console.warn 的原文 */
  readonly problems: string[] = [];
  readonly browser: Browser;
  readonly targetId: string;
  readonly sessionId: string;
  #modifiers = 0;
  #pressed = false;

  constructor(browser: Browser, targetId: string, sessionId: string) {
    this.browser = browser;
    this.targetId = targetId;
    this.sessionId = sessionId;
    browser.on(({ method, params, sessionId: from }) => {
      if (from !== sessionId) return;
      if (method === 'Runtime.exceptionThrown') {
        const { exceptionDetails } = params as {
          exceptionDetails: { text: string; exception?: { description?: string } };
        };
        this.problems.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      if (method === 'Runtime.consoleAPICalled') {
        const { type, args } = params as {
          type: string;
          args: { value?: unknown; description?: string }[];
        };
        if (type === 'error' || type === 'warning')
          this.problems.push(
            args.map((arg) => arg.description ?? JSON.stringify(arg.value) ?? '').join(' '),
          );
      }
    });
  }

  send<T>(method: string, params: object = {}, limit?: number): Promise<T> {
    return this.browser.send<T>(method, params, this.sessionId, limit);
  }

  async prepare({ width, height }: { width: number; height: number }) {
    await Promise.all([this.send('Page.enable'), this.send('Runtime.enable')]);
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    // 无界面的窗口没有系统焦点，这样页面才会按有焦点处理 :focus-visible 和键盘
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  }

  /** 每次打开页面时，在页面自己的脚本之前运行 */
  async beforeLoad(script: string) {
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
  }

  async goto(url: string) {
    this.problems.length = 0;
    this.#modifiers = 0;
    const loaded = new Promise<void>((resolve) => {
      const off = this.browser.on(({ method, sessionId }) => {
        if (method !== 'Page.loadEventFired' || sessionId !== this.sessionId) return;
        off();
        resolve();
      });
    });
    await this.send('Page.navigate', { url });
    await Promise.race([
      loaded,
      sleep(20_000, undefined, { ref: false }).then(() => {
        throw new BrowserError('页面 20 秒内没有加载完');
      }),
    ]);
  }

  /** 在页面里运行一个函数，参数和返回值都要能转成 JSON */
  async run<A extends unknown[], R>(
    fn: (...args: A) => R | Promise<R>,
    ...args: A
  ): Promise<Awaited<R>> {
    const { result, exceptionDetails } = await this.send<{
      result: { value?: unknown };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression: `(${fn.toString()})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails)
      throw new BrowserError(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value as Awaited<R>;
  }

  /** 等到页面里的函数返回真值；超时返回最后一次的值 */
  async until<A extends unknown[], R>(
    fn: (...args: A) => R,
    args: A,
    accept: (value: Awaited<R>) => boolean = Boolean,
    limit = 5000,
  ): Promise<Awaited<R>> {
    const end = Date.now() + limit;
    for (;;) {
      const value = await this.run(fn, ...args);
      if (accept(value) || Date.now() > end) return value;
      await sleep(25);
    }
  }

  /** 等浏览器画完两帧：交互触发的渲染、测量和重新布局都结束 */
  async settle() {
    await this.run(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)));
        }),
    );
  }

  async move({ x, y }: Point) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: this.#pressed ? 'left' : 'none',
      buttons: this.#pressed ? 1 : 0,
      modifiers: this.#modifiers,
    });
  }

  async down({ x, y }: Point, clickCount = 1) {
    this.#pressed = true;
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount,
      modifiers: this.#modifiers,
    });
  }

  async up({ x, y }: Point, clickCount = 1) {
    this.#pressed = false;
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount,
      modifiers: this.#modifiers,
    });
  }

  async click(at: Point) {
    await this.move(at);
    await this.down(at);
    await this.up(at);
    await this.settle();
  }

  /** 按住左键，经过 steps 个点拖到终点。hold 为真时停在终点不松手 */
  async drag(from: Point, to: Point, { steps = 4, hold = false } = {}) {
    await this.move(from);
    await this.down(from);
    for (let step = 1; step <= steps; step++) {
      await this.move({
        x: from.x + ((to.x - from.x) * step) / steps,
        y: from.y + ((to.y - from.y) * step) / steps,
      });
    }
    if (!hold) await this.up(to);
    await this.settle();
  }

  async wheel({ x, y }: Point, deltaY: number) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
    await this.settle();
  }

  async keyDown(key: string) {
    if (key in modifierBits) this.#modifiers |= modifierBits[key as Modifier];
    const { code, keyCode, text } = keys[key] ?? {
      code: `Key${key.toUpperCase()}`,
      keyCode: key.toUpperCase().charCodeAt(0),
      text: key,
    };
    const typed = this.#modifiers & ~modifierBits.Shift ? undefined : text;
    await this.send('Input.dispatchKeyEvent', {
      type: typed === undefined ? 'rawKeyDown' : 'keyDown',
      key,
      code,
      text: typed,
      windowsVirtualKeyCode: keyCode,
      modifiers: this.#modifiers,
    });
  }

  async keyUp(key: string) {
    if (key in modifierBits) this.#modifiers &= ~modifierBits[key as Modifier];
    const { code, keyCode } = keys[key] ?? {
      code: `Key${key.toUpperCase()}`,
      keyCode: key.toUpperCase().charCodeAt(0),
    };
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers: this.#modifiers,
    });
  }

  async press(key: string, ...modifiers: Modifier[]) {
    for (const modifier of modifiers) await this.keyDown(modifier);
    await this.keyDown(key);
    await this.keyUp(key);
    for (const modifier of modifiers.toReversed()) await this.keyUp(modifier);
    await this.settle();
  }

  /** 在当前焦点处输入文字 */
  async type(text: string) {
    await this.send('Input.insertText', { text });
    await this.settle();
  }

  async screenshot(file: string, clip?: Box, scale = 1) {
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      ...(clip ? { clip: { ...clip, scale } } : {}),
    });
    writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async close() {
    await this.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}

/** 量耗时的脚本要按屏幕的节奏来，把 unlimitedFrames 设成 false */
export async function openBrowser({ unlimitedFrames = true } = {}): Promise<Browser> {
  return new Browser(unlimitedFrames).ready();
}
