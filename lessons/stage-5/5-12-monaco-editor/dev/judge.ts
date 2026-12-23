// 判题的公共部分：打包一次、开一个浏览器，每条要求用一张新页面。5.13 也用这一份。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import { openBrowser, type Browser, type Page } from './browser.ts';
import { bundle, PageBuildError, PageServer } from './serve.ts';

export interface Report {
  /** 做了什么操作 */
  did: string;
  expected: string;
  actual: string;
  /** 该去看的文件和位置 */
  look: string;
}

export function fail({ did, expected, actual, look }: Report): never {
  throw new Error(`发生了什么：${did}\n期望：${expected}\n实际：${actual}\n去看：${look}`);
}

export class JudgePage {
  readonly page: Page;
  readonly server: PageServer;
  readonly target: string;
  readonly url: string;

  constructor(page: Page, server: PageServer, target: string, url: string) {
    this.page = page;
    this.server = server;
    this.target = target;
    this.url = url;
  }

  /** 指出练习里的位置：文件加上某段代码所在的行 */
  where(file: string, code: string): string {
    const path = join(this.target, file);
    if (!existsSync(path)) return `${file}（还没有这个文件）`;
    const line = readFileSync(path, 'utf8')
      .split('\n')
      .findIndex((text) => text.includes(code));
    return line < 0 ? `${file} 里的 ${code}` : `${file} 第 ${line + 1} 行附近的 ${code}`;
  }

  /** 等到页面变成期望的样子；等不到就用最后一次看到的值写说明 */
  async expect<R>(
    report: Omit<Report, 'actual'>,
    look: () => Promise<R>,
    accept: (value: R) => boolean,
    say: (value: R) => string = (value) => JSON.stringify(value),
    limit = 5000,
  ): Promise<R> {
    const end = Date.now() + limit;
    for (;;) {
      const value = await look();
      if (accept(value)) return value;
      if (Date.now() > end) fail({ ...report, actual: say(value) });
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  /** 页面里的定时器按先后触发：等过这么久之后，之前排的更短的定时器都已经跑完 */
  async passTimers(ms: number) {
    await this.page.run((time) => new Promise<void>((done) => setTimeout(done, time)), ms);
  }

  async center(find: (key: string) => Element | null | undefined, key: string) {
    const source = `(${find.toString()})(${JSON.stringify(key)})`;
    return this.page.run((code: string) => {
      const element = (0, eval)(code) as Element | null | undefined;
      if (!element) return null;
      element.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }, source);
  }

  /** 用真实的鼠标点名字对得上的按钮 */
  async click(name: string) {
    const at = await this.center(
      (wanted) =>
        [...document.querySelectorAll('button')].find(
          (button) => button.textContent.replace('●', '').trim() === wanted && !button.disabled,
        ),
      name,
    );
    if (!at)
      fail({
        did: `想点「${name}」按钮`,
        expected: '页面上有这个按钮，而且可以点',
        actual: `没有找到。页面上的报错：${this.page.problems[0] ?? '没有'}`,
        look: 'src/App.tsx',
      });
    await this.page.click(at);
  }
}

export function setupJudge(options: {
  target: string;
  size: { width: number; height: number };
  /** 每张页面打开之前运行 */
  prepare?: (page: JudgePage) => Promise<void> | void;
}) {
  const { target, size, prepare } = options;
  let browser: Browser;
  let output: Awaited<ReturnType<typeof bundle>>;
  let broken: PageBuildError | undefined;

  beforeAll(async () => {
    try {
      output = await bundle(target);
    } catch (error) {
      // 代码打包不了：每条要求都用这份说明报告
      if (!(error instanceof PageBuildError)) throw error;
      broken = error;
      return;
    }
    browser = await openBrowser();
  }, 90_000);
  afterAll(() => browser?.close());

  return function requirement(name: string, run: (judge: JudgePage) => Promise<void>) {
    test.concurrent(name, { timeout: 60_000 }, async () => {
      if (broken) throw broken;
      const server = new PageServer(output);
      const url = await server.listen();
      const page = await browser.newPage(size);
      const judge = new JudgePage(page, server, target, url);
      try {
        await prepare?.(judge);
        await run(judge);
      } finally {
        await page.close();
        await server.close();
      }
    });
  };
}
