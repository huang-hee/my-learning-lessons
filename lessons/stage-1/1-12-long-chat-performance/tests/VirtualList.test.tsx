import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test } from 'vitest';
import type * as ListModule from '../solution/src/VirtualList.tsx';
import { installLayout, messageIndexOf, VIEWPORT } from './fake-layout.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { VirtualList } = (await import(join(target, 'src', 'VirtualList.tsx'))) as typeof ListModule;

const ESTIMATE = 80;

/** 每条消息的真实高度，测试可以随时改；没写的按 80 */
let realHeights = new Map<number, number>();
const heightOf = (index: number) => realHeights.get(index) ?? ESTIMATE;
/** 被测组件测量过的消息下标 */
let measured = new Set<number>();
function measureItem(element: HTMLElement): number {
  const index = messageIndexOf(element);
  measured.add(index);
  return heightOf(index);
}

let layout: ReturnType<typeof installLayout>;
beforeEach(() => {
  realHeights = new Map();
  measured = new Set();
  layout = installLayout(heightOf);
});
afterEach(() => {
  cleanup();
  layout.uninstall();
});

/** 失败说明分三段：发生了什么、期望什么、实际是什么 */
function fail(what: string, expected: unknown, actual: unknown): never {
  throw new Error(`${what}\n期望：${String(expected)}\n实际：${String(actual)}`);
}

function Chat({ count, version = 0 }: { count: number; version?: number }) {
  return (
    <VirtualList
      count={count}
      estimateHeight={ESTIMATE}
      label="对话记录"
      measureItem={measureItem}
      renderItem={(index) => (
        <p data-message={index}>
          消息 {index}（第 {version} 版）
        </p>
      )}
    />
  );
}

/** 一轮一轮地派发 scroll 事件和尺寸变化，每轮都等 React 渲染完，直到没有新的变化 */
async function settle() {
  for (let round = 0; round < 50; round += 1) {
    let busy = false;
    await act(async () => {
      busy = layout.flushOnce();
      await Promise.resolve();
    });
    if (!busy) return;
  }
  fail('滚动位置和尺寸一直在变，停不下来', '几轮之内稳定', '50 轮后还在变');
}

async function mount(count: number) {
  const view = render(<Chat count={count} />);
  await settle();
  const list = screen.getByRole('list', { name: '对话记录' });
  return {
    list,
    update: async (next: { count: number; version?: number }) => {
      view.rerender(<Chat {...next} />);
      await settle();
    },
    /** 模拟用户滚动：scroll 事件由假的布局在 settle 时派发 */
    scrollTo: async (top: number) => {
      list.scrollTop = top;
      await settle();
    },
  };
}

function renderedMessages(): number[] {
  return [...document.querySelectorAll('[data-message]')].map((element) =>
    Number(element.getAttribute('data-message')),
  );
}

function expectScrollTop(list: HTMLElement, expected: number, what: string) {
  if (Math.abs(list.scrollTop - expected) > 1)
    fail(what, `scrollTop 为 ${expected}`, list.scrollTop);
}

test('一万条消息时，页面上只渲染可见的几十条', async () => {
  const { list } = await mount(10_000);
  const shown = renderedMessages();
  if (shown.length === 0) {
    fail('一条消息都没有渲染：视口高度从滚动容器的 clientHeight 读', '渲染出可见的消息', '0 条');
  }
  if (shown.length > 50) {
    fail(
      `视口高 ${VIEWPORT} 像素、每条约 ${ESTIMATE} 像素，同时能看见的不到 10 条，却渲染了 ${shown.length} 条：只渲染可见范围加上下少量缓冲`,
      '不超过 50 条',
      `${shown.length} 条`,
    );
  }
  const nodes = list.querySelectorAll('*').length;
  if (nodes > 300) fail('列表里的 DOM 节点太多', '不超过 300 个', `${nodes} 个`);
});

test('滚到中间时，渲染的正好是视口里的消息和上下少量缓冲', async () => {
  const { scrollTo } = await mount(10_000);
  await scrollTo(5000 * ESTIMATE);
  const shown = renderedMessages();
  const visible = Array.from({ length: VIEWPORT / ESTIMATE }, (_, offset) => 5000 + offset);
  const missing = visible.filter((index) => !shown.includes(index));
  if (missing.length > 0) {
    fail(
      `滚到 ${5000 * ESTIMATE} 像素时，视口里的消息没有全部渲染：按滚动位置找到第一条可见的消息，再往下渲染到视口底部`,
      `渲染第 5000～${5000 + VIEWPORT / ESTIMATE - 1} 条`,
      shown.length === 0
        ? '一条都没有'
        : `渲染的是第 ${Math.min(...shown)}～${Math.max(...shown)} 条，缺 ${missing.join('、')}`,
    );
  }
  if (Math.min(...shown) < 4980 || Math.max(...shown) > 5027) {
    fail(
      '视口外渲染得太多：上下各缓冲几条就够了',
      '在第 4980～5027 条之间',
      `第 ${Math.min(...shown)}～${Math.max(...shown)} 条`,
    );
  }
});

test('上方的消息变高时补偿滚动位置，画面不跳', async () => {
  // 第 50～99 条的真实高度是 120，比估计的 80 高；其余正好 80
  for (let index = 50; index < 100; index += 1) realHeights.set(index, 120);
  const { list, scrollTo, update } = await mount(200);
  await scrollTo(110 * ESTIMATE);

  // 往上滚到第 100 条：它上方缓冲区里的几条第一次渲染、第一次测量，每条比估计高 40
  const before = new Set(measured);
  await scrollTo(100 * ESTIMATE);
  const grown = [...measured].filter((index) => index < 100 && !before.has(index)).length;
  if (grown === 0) {
    fail(
      '滚到第 100 条时，它上方的几条应该作为缓冲渲染出来并测量',
      '上方有消息第一次被测量',
      '没有',
    );
  }
  expectScrollTop(
    list,
    100 * ESTIMATE + grown * 40,
    `视口上方有 ${grown} 条消息量出来比估计高了 ${grown * 40} 像素，它们把下面的内容往下推。scrollTop 要跟着加上这么多，画面里的内容才不动`,
  );

  // 视口里的消息变高，上沿以上的内容没变，滚动位置不该动
  const settled = list.scrollTop;
  realHeights.set(103, 300);
  await update({ count: 200, version: 1 });
  expectScrollTop(
    list,
    settled,
    '视口里的第 103 条变高时不应该补偿：变高的部分在视口上沿下面，只会把它下面的内容往下推',
  );
});

test('打开时停在最新消息，生成新内容时自动贴底', async () => {
  const { list, update } = await mount(50);
  expectScrollTop(
    list,
    50 * ESTIMATE - VIEWPORT,
    '打开会话时应该停在最新的消息：scrollTop 等于总高度减视口高度',
  );

  // 最后一条正在生成，越来越高
  realHeights.set(49, 300);
  await update({ count: 50, version: 1 });
  expectScrollTop(list, 49 * ESTIMATE + 300 - VIEWPORT, '最后一条变高后，应该跟着滚到底');

  await update({ count: 51, version: 1 });
  expectScrollTop(list, 50 * ESTIMATE + 300 - VIEWPORT, '来了新消息，应该跟着滚到底');

  // 生成得快时：最后一条刚量出新高度、还没滚到底，就来了一次滚动事件。
  // 用户并没有往上滚，离底部的距离变大只是因为内容变高了
  realHeights.set(50, 400);
  await act(async () => {
    layout.notifyResize();
    fireEvent.scroll(list);
    await Promise.resolve();
  });
  await update({ count: 51, version: 2 });
  expectScrollTop(
    list,
    49 * ESTIMATE + 300 + 400 - VIEWPORT,
    '最后一条变高之后、滚到底之前来了一次滚动事件，用户并没有往上滚，应该继续贴底：离开底部只看用户有没有往上滚，不看离底部多远',
  );
});

test('滚动容器变高时（窗口变大、上方的提示条消失）仍然贴底，用户往上滚过时也不会被拉回', async () => {
  const { list, scrollTo, update } = await mount(50);
  // 停在底部时容器变高：浏览器把 scrollTop 收回到新的最大值，再派发 scroll 事件
  await act(async () => {
    layout.resizeViewport(700);
    await Promise.resolve();
  });
  realHeights.set(49, 300);
  await update({ count: 50, version: 1 });
  expectScrollTop(
    list,
    49 * ESTIMATE + 300 - 700,
    '容器从 600 变成 700 高之后，最后一条变高了，应该继续贴底。容器变高时浏览器会把 scrollTop 往回收并派发 scroll 事件，这时用上一次渲染存下的视口高度（600）去判断，会误以为离开了底部；滚动事件里要读滚动容器当前的 clientHeight',
  );

  // 用户往上滚了以后，容器再变高、变矮，都不能把他拉回底部
  await scrollTo(1000);
  for (const height of [800, 500]) {
    await act(async () => {
      layout.resizeViewport(height);
      await Promise.resolve();
    });
    await update({ count: 51, version: height });
    expectScrollTop(list, 1000, `用户往上滚过以后，容器变成 ${height} 高，不应该被拉回底部`);
  }
});

test('用户往上滚之后不再被拉回底部，滚回底部后恢复贴底', async () => {
  const { list, scrollTo, update } = await mount(50);
  await scrollTo(1000);
  realHeights.set(49, 400);
  await update({ count: 52, version: 1 });
  expectScrollTop(list, 1000, '用户往上滚了，正在读上面的内容：生成新内容时不能把他拉回底部');

  // 滚到最底下：浏览器会把滚动位置限制在内容底部
  await scrollTo(Number.MAX_SAFE_INTEGER);
  realHeights.set(51, 200);
  await update({ count: 52, version: 2 });
  const total = 50 * ESTIMATE + 400 + 200;
  expectScrollTop(list, total - VIEWPORT, '用户滚回了底部，之后的新内容应该重新自动贴底');
});

test('不在底部时来了新消息，显示「N 条新消息」，点击回到底部', async () => {
  const { list, scrollTo, update } = await mount(50);
  await update({ count: 51 });
  if (screen.queryByRole('button', { name: /新消息/ }) !== null) {
    fail('停在底部时新消息会直接显示在眼前，不需要提示', '没有「新消息」按钮', '有');
  }

  await scrollTo(1000);
  await update({ count: 53 });
  const button = screen.queryByRole('button', { name: /新消息/ });
  if (button === null)
    fail('用户往上滚了以后来了 2 条新消息，应该提示', '「2 条新消息」按钮', '没有按钮');
  if (!(button.textContent ?? '').includes('2')) {
    fail('提示里的条数不对：从离开底部那一刻算起', '包含 2', button.textContent);
  }

  fireEvent.click(button);
  await settle();
  expectScrollTop(list, 53 * ESTIMATE - VIEWPORT, '点了「新消息」按钮，应该回到底部');
  if (screen.queryByRole('button', { name: /新消息/ }) !== null) {
    fail('回到底部后提示应该消失', '没有「新消息」按钮', '还在');
  }
});
