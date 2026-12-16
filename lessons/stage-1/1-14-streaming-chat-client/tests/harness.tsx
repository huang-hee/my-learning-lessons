import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import {
  startFakeAgent,
  type FakeAgent,
  type FakeAgentOptions,
  type FakeRun,
  type RecordedRequest,
} from '@mll/lesson-kit/fake-agent';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import { installLayout, type FakeLayout } from './fake-layout.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;

// waitFor 超时时只保留断言本身的说明，不附带整页 DOM
configure({
  getElementError: (message) =>
    Object.assign(new Error(message ?? ''), { name: 'ElementNotFound' }),
  asyncUtilTimeout: 2000,
});

/** 断线后要等 0.5～1 秒的重连退避（1.11 的默认值），等这类结果时用更长的上限 */
export const RECONNECT_TIMEOUT = { timeout: 5000 };

let agent: FakeAgent | undefined;
let layout: FakeLayout;
/** 页面渲染时抛出的异常：由错误边界接住，记在这里，这条要求按它报告 */
let crash: Error | undefined;

/** 接住页面渲染时抛出的异常：不让它变成「未捕获的异常」，判题按要求逐条报告 */
class CrashBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: Error) {
    crash ??= error;
  }
  override render() {
    return this.state.failed ? <p>页面出错了</p> : this.props.children;
  }
}

function renderApp(api: { baseUrl: string; apiKey: string }) {
  render(
    <CrashBoundary>
      <App api={api} />
    </CrashBoundary>,
  );
}

/** 异常发生在 src/ 下哪个文件的哪一行 */
function locate(error: Error): string {
  const at = /\/src\/([\w.-]+):(\d+)/.exec(error.stack ?? '');
  return at === null ? '' : `（src/${at[1]} 第 ${at[2]} 行）`;
}

function crashed(error: Error): never {
  const where = locate(error);
  if (where === '') {
    return fail('判题过程中出错了', '正常运行', `${error.name}: ${error.message}`);
  }
  return fail(
    `页面的代码运行时抛出了 ${error.name}${where}`,
    '正常运行，不抛出异常',
    `${error.name}: ${error.message}`,
  );
}

/** Testing Library 找不到元素时的英文说明，改写成三段 */
function notFound(error: Error): never {
  const match = /role[= ]"([^"]+)" and name [`"]([^`"]+)[`"]/.exec(error.message);
  const what = match === null ? '要操作的元素' : `「${match[2]}」（${match[1]}）`;
  return fail(`页面上找不到${what}`, `页面上有${what}`, `没有找到${pageAlerts()}`);
}

/**
 * 一条要求。断言失败照原样报告；被测代码自己抛出的异常（如 TypeError）也写成「说明、期望、实际」三段，
 * 并指出出错的文件和行号
 */
export function requirement(name: string, body: () => Promise<void>) {
  test(name, async () => {
    try {
      await body();
    } catch (error) {
      // 页面先出了错，后面的断言失败只是结果：报告最初的异常
      if (crash !== undefined) crashed(crash);
      if (
        !(error instanceof Error) ||
        error.name === 'AssertionError' ||
        /\n期望：/.test(error.message)
      ) {
        throw error;
      }
      if (error.name === 'ElementNotFound') notFound(error);
      crashed(error);
    }
    if (crash !== undefined) crashed(crash);
  });
}

/** 每个测试文件调用一次：每条用例一个新的假服务、干净的存储和假布局 */
export function setupHarness() {
  beforeEach(() => {
    crash = undefined;
    sessionStorage.clear();
    localStorage.clear();
    layout = installLayout();
  });
  afterEach(async () => {
    cleanup();
    layout.uninstall();
    await agent?.close();
    agent = undefined;
  });
}

export interface Chat {
  fake: FakeAgent;
  user: UserEvent;
  /** 模拟刷新页面：卸载整页再重新打开，假服务和浏览器存储都还在 */
  refresh: () => void;
}

/** 打开对话页，连到一个新的假服务。viewport 是对话记录的可见高度 */
export async function openChat(
  options: { viewport?: number; agent?: FakeAgentOptions } = {},
): Promise<Chat> {
  agent = await startFakeAgent(options.agent);
  const fake = agent;
  layout.viewport = options.viewport ?? 4000;
  const api = { baseUrl: fake.url, apiKey: fake.apiKey };
  renderApp(api);
  return {
    fake,
    user: userEvent.setup(),
    refresh: () => {
      cleanup();
      renderApp(api);
    },
  };
}

export function composer(): HTMLTextAreaElement {
  return screen.getByRole('textbox', { name: '输入消息' });
}

export function sendButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: '发送' });
}

/** 在输入框里输入文字，点「发送」 */
export async function sendMessage(user: UserEvent, text: string) {
  await user.click(composer());
  await user.paste(text);
  await user.click(sendButton());
}

/** 发起任务的请求（POST /v1/runs） */
export function createRequests(fake: FakeAgent): RecordedRequest[] {
  return fake.requests.filter(
    (request) => request.method === 'POST' && request.path === '/v1/runs',
  );
}

export function eventRequests(fake: FakeAgent): RecordedRequest[] {
  return fake.requests.filter((request) => /\/events/.test(request.path));
}

export function bodyOf(request: RecordedRequest | undefined): Record<string, unknown> {
  return (request?.body ?? {}) as Record<string, unknown>;
}

/** 发一条消息，等服务端建好任务、页面连上它的事件流，再放出 run.started */
export async function sendAndStart(chat: Chat, text: string): Promise<FakeRun> {
  await sendMessage(chat.user, text);
  const run = await nextRun(chat.fake);
  await waitForStream(run);
  run.start();
  return run;
}

/** 等页面发起的下一个任务 */
export async function nextRun(fake: FakeAgent): Promise<FakeRun> {
  try {
    return await fake.nextRun(2000);
  } catch {
    return fail(
      '点了「发送」，2 秒内服务端没有建好任务',
      '收到一个发起任务的请求（POST /v1/runs）并建好任务',
      `收到 ${createRequests(fake).length} 个发起任务的请求，都没有建成任务${pageAlerts()}`,
    );
  }
}

/** 等页面连上这个任务的事件流 */
export async function waitForStream(run: FakeRun) {
  await waitFor(() =>
    expect(
      fakeOf().openConnections() > 0,
      '任务建好后，页面应该连上它的事件流（GET /v1/runs/{run_id}/events）',
    ).toBe(true),
  );
  await waitFor(() =>
    expect(
      eventRequests(fakeOf()).some((request) => request.path.includes(run.id)),
      '页面应该订阅刚建好的这个任务的事件流',
    ).toBe(true),
  );
}

function fakeOf(): FakeAgent {
  if (agent === undefined) throw new Error('还没有打开对话页');
  return agent;
}

/** 放出一整段回复并结束这个任务 */
export function reply(run: FakeRun, text: string) {
  run.delta(text);
  run.endMessage();
  run.complete();
}

/** 对话记录 */
export function chatList(): HTMLElement {
  return screen.getByRole('list', { name: '对话记录' });
}

/** 页面上的提示（role="alert"）：起始代码在这里写明还没完成的是第几步、哪个文件、哪个函数 */
export function pageAlerts(): string {
  const texts = screen.queryAllByRole('alert').map((element) => element.textContent ?? '');
  return texts.length === 0 ? '' : `；页面上的提示：${texts.join('；')}`;
}

/** 页面上应当出现这段文字（放在一个元素里，不被拆开） */
export async function expectText(text: string, when: string) {
  await waitFor(() => {
    if (countText(text) === 0) {
      fail(`${when}，页面上应该显示「${text}」`, `显示「${text}」`, `没有找到${pageAlerts()}`);
    }
  });
}

/** 等页面上出现这个按钮 */
export async function findButton(name: string, when: string): Promise<HTMLElement> {
  let found: HTMLElement | undefined;
  await waitFor(() => {
    found = screen.queryAllByRole('button', { name })[0];
    if (found === undefined) {
      fail(`${when}，页面上应该有「${name}」按钮`, `有「${name}」按钮`, `没有找到${pageAlerts()}`);
    }
  });
  return found!;
}

/** 这段文字出现了几次（输入框里的不算） */
export function countText(text: string | RegExp): number {
  return screen.queryAllByText(text, { ignore: 'script, style, textarea' }).length;
}

/** a 在页面上排在 b 前面 */
export function isBefore(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

export function textElement(text: string): HTMLElement {
  return screen.getAllByText(text, { ignore: 'script, style, textarea' })[0]!;
}

/** 工具卡片：ToolCard 的根元素带 aria-label「工具调用 名称」 */
export async function findCard(name: string): Promise<HTMLElement> {
  return screen.findByRole('region', { name: `工具调用 ${name}` });
}

export async function expectCardLabel(card: () => HTMLElement, label: string, when: string) {
  await waitFor(() =>
    expect(card().textContent ?? '', `${when}，卡片上应显示「${label}」`).toContain(label),
  );
}

export function cardButton(card: HTMLElement, name: string): HTMLElement {
  const button = within(card).queryByRole('button', { name });
  if (button === null) {
    const names = within(card)
      .queryAllByRole('button')
      .map((element) => `「${element.textContent ?? ''}」`);
    fail(
      `工具卡片上应该有「${name}」按钮`,
      `有「${name}」按钮`,
      names.length === 0 ? '卡片上没有按钮' : `卡片上只有 ${names.join('')}`,
    );
  }
  return button;
}

export function approvalRequests(fake: FakeAgent): RecordedRequest[] {
  return fake.requests.filter((request) => request.path.includes('/approvals/'));
}

/** 等一会儿，确认某件事没有发生：先让该发生的都发生完 */
export async function quiet(ms = 300) {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

/** 一轮一轮地派发 scroll 事件，每轮都等 React 渲染完，直到滚动位置不再变 */
export async function settle() {
  for (let round = 0; round < 50; round += 1) {
    let busy = false;
    await act(async () => {
      busy = layout.flushScroll();
      await Promise.resolve();
    });
    if (!busy) return;
  }
  throw new Error('滚动位置一直在变，停不下来\n期望：几轮之内稳定\n实际：50 轮后还在变');
}

/** 用户把对话记录滚到 top（像素） */
export async function scrollListTo(top: number) {
  const list = chatList();
  await act(async () => {
    list.scrollTop = top;
    await Promise.resolve();
  });
  await settle();
}

export function atBottom(list: HTMLElement): boolean {
  return list.scrollTop + list.clientHeight >= list.scrollHeight - 8;
}

/** 放出 count 段独立的回复（每段一条消息），把对话记录撑长 */
export function manyMessages(run: FakeRun, count: number, prefix = '第') {
  for (let index = 1; index <= count; index += 1) {
    run.delta(`${prefix} ${index} 段`);
    run.endMessage();
  }
}

/** 测试失败说明的三段式 */
export function fail(what: string, expected: unknown, actual: unknown): never {
  throw new Error(`${what}\n期望：${String(expected)}\n实际：${String(actual)}`);
}
