import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import { expect } from 'vitest';
import type * as RenderLogModule from '../solution/src/renderLog.ts';

const lessonDir = join(dirname(fileURLToPath(import.meta.url)), '..');
// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target = process.env['LESSON_TARGET'] ?? join(lessonDir, 'solution');

/**
 * 被测文件所在的代码目录。课文「动手写」的分步快照只放到那一步为止写过的几版，
 * 还没写的那一版（连同它用到的渲染计数）整版从起始代码里取。
 */
function rootOf(file: string): string {
  return existsSync(join(target, 'src', file)) ? target : join(lessonDir, 'starter');
}

/**
 * 在用例里按需导入被测代码：某一版的文件出错，只影响用到它的那几条要求。
 * 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致。
 */
export async function load<M>(file: string): Promise<M> {
  return (await import(join(rootOf(file), 'src', file))) as M;
}

/** 与 file 同一个代码目录里的渲染计数，和页面组件用的是同一个模块。 */
export async function loadRenderLog(file: string): Promise<typeof RenderLogModule> {
  return (await import(join(rootOf(file), 'src', 'renderLog.ts'))) as typeof RenderLogModule;
}

/** 渲染一版页面。渲染时陷入无限更新（React 报 Maximum update depth exceeded）时，换成看得懂的说明。 */
export function renderPage(Page: ComponentType, version: string): void {
  try {
    render(<Page />);
  } catch (error) {
    throw explainRenderError(error, `渲染「${version}」页面时出错`);
  }
}

/** 在 act 里执行一次页面操作，出错时同样给出说明。 */
export function interact(action: () => void, what: string): void {
  try {
    action();
  } catch (error) {
    throw explainRenderError(error, `${what}时出错`);
  }
}

export function explainRenderError(error: unknown, what: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('Maximum update depth exceeded')) {
    return new Error(
      `${what}：组件陷入了无限渲染。` +
        'useSyncExternalStore 的 getSnapshot 每次调用都返回一个新对象时，React 每次比较都认为数据变了；' +
        'store 没变时要返回上一次的结果\n' +
        '期望：渲染一次就停下来\n' +
        '实际：渲染几十次后 React 放弃，抛出 Maximum update depth exceeded',
      { cause: error },
    );
  }
  return new Error(`${what}\n期望：不抛出错误\n实际：${message}`, { cause: error });
}

// region page-driver
/** 按页面上看得到的内容读写会话列表页，三版共用。 */
export const page = {
  rows(): string[] {
    const list = screen.getByRole('region', { name: '会话列表' });
    return within(list)
      .queryAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? '');
  },
  selectedRow(): string | null {
    const list = screen.getByRole('region', { name: '会话列表' });
    const pressed = within(list).queryByRole('button', { pressed: true });
    return pressed?.getAttribute('aria-label') ?? null;
  },
  summary(): string {
    return screen.getByTestId('unread-summary').textContent ?? '';
  },
  detail(): string | null {
    return screen.queryByTestId('detail-title')?.textContent ?? null;
  },
  type(query: string): void {
    interact(
      () =>
        fireEvent.change(screen.getByRole('searchbox', { name: '搜索会话' }), {
          target: { value: query },
        }),
      `输入搜索词「${query}」`,
    );
  },
  select(title: string): void {
    const list = screen.getByRole('region', { name: '会话列表' });
    const row = within(list)
      .getAllByRole('button')
      .find((button) => (button.getAttribute('aria-label') ?? '').startsWith(title));
    expect(row, `列表里应该有「${title}」这一行`).toBeDefined();
    interact(() => fireEvent.click(row!), `点击「${title}」`);
  },
  receive(title: string): void {
    interact(
      () => fireEvent.click(screen.getByRole('button', { name: `让「${title}」收到一条新消息` })),
      `让「${title}」收到新消息`,
    );
  },
  markAllRead(): void {
    interact(
      () => fireEvent.click(screen.getByRole('button', { name: '全部标为已读' })),
      '点击「全部标为已读」',
    );
  },
};
// endregion page-driver

/**
 * 三版共用的操作脚本：搜索、选中、来消息、全部已读。每一步都检查列表、未读数和详情。
 * 页面必须已经渲染好。
 */
/** 会话数据变了、列表上的数字却没变时，最常见的原因 */
const STALE_LIST_HINT =
  '。数字没跟着变，多半是把筛选结果另存成了一份 state，只在输入搜索词时更新：' +
  '列表要在每次渲染时由会话数据和搜索词现算出来，不另存';

export function expectConsistentBehavior(): void {
  expect(page.rows(), '刚打开页面时，列表里应该有全部 5 个会话和各自的未读数').toEqual([
    '产品评审，2 条未读',
    '前端周会，3 条未读',
    'Agent 服务排障',
    '设计稿走查，1 条未读',
    '周报汇总',
  ]);
  expect(page.summary(), '刚打开页面时的未读数').toBe('6 条未读 · 3 个会话');
  expect(page.detail(), '刚打开页面时还没有选中会话').toBeNull();

  page.type('周');
  expect(page.rows(), '输入「周」后，列表只剩标题里有「周」的会话').toEqual([
    '前端周会，3 条未读',
    '周报汇总',
  ]);
  expect(page.summary(), '搜索只影响列表，未读数不变').toBe('6 条未读 · 3 个会话');

  page.select('前端周会');
  expect(
    page.rows(),
    `点击「前端周会」后它的未读清零，列表里这一行不再显示未读数${STALE_LIST_HINT}`,
  ).toEqual(['前端周会', '周报汇总']);
  expect(page.selectedRow(), '点击「前端周会」后，这一行应该处于选中状态').toBe('前端周会');
  expect(page.detail(), '点击「前端周会」后，详情里应该显示它').toBe('前端周会');
  expect(page.summary(), '选中会话会把它的 3 条未读清零，未读数随之减少').toBe(
    '3 条未读 · 2 个会话',
  );

  page.type('');
  expect(page.rows(), '清空搜索词后，列表恢复全部 5 个会话').toHaveLength(5);
  expect(page.selectedRow(), '清空搜索词后，选中的会话不变').toBe('前端周会');

  page.receive('产品评审');
  expect(page.rows()[0], `「产品评审」收到新消息后，未读从 2 条变成 3 条${STALE_LIST_HINT}`).toBe(
    '产品评审，3 条未读',
  );
  expect(page.summary(), '别的会话来消息后，未读数随之增加').toBe('4 条未读 · 2 个会话');
  expect(page.detail(), '别的会话来消息，详情仍然显示选中的会话').toBe('前端周会');

  page.type('产品');
  expect(page.rows(), '输入「产品」后，列表只剩「产品评审」').toEqual(['产品评审，3 条未读']);
  expect(
    page.detail(),
    '选中的会话被搜索词筛掉了，选中项也不应该丢：详情仍然显示「前端周会」',
  ).toBe('前端周会');

  page.markAllRead();
  expect(page.summary(), '点击「全部标为已读」后，未读数清零').toBe('没有未读消息');
  expect(page.rows(), `全部已读后，列表里的未读标记也消失${STALE_LIST_HINT}`).toEqual(['产品评审']);
}

/** 页面上的区块，按页面顺序排列；也是渲染计数里的名字。 */
export const PANELS = ['搜索框', '会话列表', '未读数', '会话详情', '工具栏', '页脚'] as const;

/** 执行一次操作，返回这次操作里重新渲染过的区块（按页面顺序）。 */
export function renderedDuring(
  log: typeof RenderLogModule,
  action: () => void,
): (typeof PANELS)[number][] {
  const before = log.renderCounts();
  action();
  const after = log.renderCounts();
  return PANELS.filter((name) => (after[name] ?? 0) > (before[name] ?? 0));
}
