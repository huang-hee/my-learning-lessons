import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, configure, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type * as PageModule from '../solution/src/SessionPage.tsx';
import type * as RenderLogModule from '../solution/src/renderLog.ts';
import type * as SessionsModule from '../solution/src/sessions.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致。
// 渲染记录必须和页面用同一个模块实例，所以也从被测目录导入
const { SessionPage } = (await import(join(target, 'src', 'SessionPage.tsx'))) as typeof PageModule;
const { takeRemounts, takeRenders } = (await import(
  join(target, 'src', 'renderLog.ts')
)) as typeof RenderLogModule;
const { createSessions } = (await import(
  join(target, 'src', 'sessions.ts')
)) as typeof SessionsModule;

// 断言失败时只保留说明本身，不附带整页 DOM（40 行会话会把说明淹没）
configure({ getElementError: (message) => new Error(message ?? '') });

afterEach(() => {
  cleanup();
});

// 计数口径：行组件每次「提交到页面」的渲染记一次。判题不包 StrictMode，被 memo 跳过的行不记。
const COUNT = 40;

/** 渲染页面，清掉首次挂载的记录。会话 1 默认选中；会话 3、6、9…… 带未读。 */
function setup() {
  const user = userEvent.setup();
  render(<SessionPage initialSessions={createSessions(COUNT)} />);
  takeRenders();
  takeRemounts();
  return { user, input: screen.getByRole('textbox', { name: '新会话标题' }) };
}

/** 上一次取记录以来，重新渲染过的行的标题（按出现顺序，同一行渲染几次就出现几次）。 */
function renderedRows(): string[] {
  return takeRenders()
    .filter((record) => record.component === 'SessionRow')
    .map((record) => titleOf(record.key));
}

/** 行的简称：初始的会话写成「会话 5」，新建的会话写标题 */
function titleOf(id: string): string {
  const numbered = /^s-(\d+)$/.exec(id);
  if (numbered) return `会话 ${numbered[1]}`;
  const item = document.querySelector(`li[data-session-id="${id}"]`);
  return item instanceof HTMLElement ? rowTitle(item) : id;
}

function rows(): HTMLElement[] {
  const list = screen.getByRole('list', { name: '会话列表' });
  return within(list).getAllByRole('listitem');
}

function rowTitle(item: HTMLElement): string {
  return item.querySelector('.row__title')?.textContent ?? '';
}

function rowButton(title: string): HTMLElement {
  const item = rows().find((row) => rowTitle(row).startsWith(title));
  if (!item) throw new Error(`列表里找不到「${title}」这一行`);
  return within(item).getByRole('button');
}

function unreadOf(title: string): string {
  return within(rowButton(title)).queryByLabelText(/条未读/)?.textContent ?? '0';
}

/** 按编号排序，「会话 9」排在「会话 10」前面 */
function sortRows(titles: string[]): string[] {
  return titles.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}

function describeRows(titles: string[]): string {
  if (titles.length === 0) return '没有行重新渲染';
  const shown = titles.slice(0, 4).join('、');
  return `${titles.length} 次行渲染（${shown}${titles.length > 4 ? '……' : ''}）`;
}

/**
 * 已有的行不该被卸载再挂载。先查这一条：行被整个重建时渲染次数也不对，
 * 但只看次数猜不到原因。
 */
function expectNoRemount(action: string): void {
  const remounted = takeRemounts()
    .filter((record) => record.component === 'SessionRow')
    .map((record) => titleOf(record.key));
  const shown = remounted.slice(0, 4).join('、');
  expect(
    remounted.length === 0
      ? '没有行被卸载重建'
      : `${remounted.length} 行被卸载后重新挂载（${shown}${remounted.length > 4 ? '……' : ''}）`,
    `${action}，已有的行不该被卸载再重新挂载。整行被重建，多半是在组件函数里调用了 memo()：` +
      '每次渲染都得到一个新的组件类型，React 当它是另一种组件，只能卸载旧的、挂载新的，memo 根本没机会比较 props。' +
      '把 memo(SessionRow) 写在组件外面（模块顶层），整个页面只创建一次',
  ).toBe('没有行被卸载重建');
}

test('在新会话标题里打字时，列表里的行一次都不重新渲染', async () => {
  const { user, input } = setup();
  await user.type(input, '周报');

  expectNoRemount('在标题框里输入「周报」后');
  const rendered = renderedRows();
  expect(
    describeRows(rendered),
    `在标题框里输入「周报」（按键 2 次）后，列表里的行不该重新渲染：标题和列表无关。` +
      `把标题的 state 移进只包含输入框的组件，或者让行组件跳过 props 没变的渲染`,
  ).toBe(describeRows([]));
});

test('选中一行时，只重新渲染之前选中的和新选中的两行', async () => {
  const { user } = setup();

  await user.click(rowButton('会话 5：'));
  expectNoRemount('点击会话 5 后');
  expect(
    describeRows(sortRows(renderedRows())),
    '会话 1 选中时点击会话 5：只有这两行的 selected 变了，其余 38 行应当跳过渲染。' +
      '用 memo 包住行组件，并让每行的 session、onSelect 在没变时保持同一个引用' +
      '（onSelect 的 useCallback 依赖里不能有 selectedId、sessions 这类每次选中都会变的值）',
  ).toBe(describeRows(['会话 1', '会话 5']));

  await user.click(rowButton('会话 9：'));
  expect(
    describeRows(sortRows(renderedRows())),
    '接着点击会话 9：同样只该重新渲染会话 5 和会话 9',
  ).toBe(describeRows(['会话 5', '会话 9']));
});

test('新建会话时，只渲染新加的那一行，已有的行不重新渲染', async () => {
  const { user, input } = setup();
  await user.type(input, '周报');
  renderedRows();

  await user.keyboard('{Enter}');
  expectNoRemount('新建会话「周报」后');
  expect(
    describeRows(renderedRows()),
    '新建会话「周报」后，已有的 40 行 props 都没变，只有新的一行需要渲染。' +
      '全部重新渲染时，检查 onSelect 是否每次渲染都是新函数、key 是否用了数组下标',
  ).toBe(describeRows(['周报']));
});

test('点击一行后，详情显示这个会话，它的未读数清零', async () => {
  const { user } = setup();
  expect(unreadOf('会话 3：'), '会话 3 开始时应该有 4 条未读').toBe('4');

  await user.click(rowButton('会话 3：'));
  const detail = screen.getByRole('region', { name: '会话详情' });
  expect(
    within(detail).queryByRole('heading')?.textContent,
    '点击会话 3 后，详情应该显示会话 3 的标题',
  ).toBe('会话 3：部署脚本');
  expect(unreadOf('会话 3：'), '点击会话 3 后，它的未读数应该清零').toBe('0');
  expect(rowButton('会话 3：').getAttribute('aria-current'), '会话 3 应该标记为选中').toBe('true');
  expect(rowButton('会话 1：').getAttribute('aria-current'), '会话 1 不应再标记为选中').toBeNull();
  expect(unreadOf('会话 6：'), '没点过的会话 6 未读数不变').toBe('2');
});

test('输入标题后按回车或点「新建」，新会话出现在列表最上面，输入框清空', async () => {
  const { user, input } = setup();
  await user.type(input, '  周报  {Enter}');
  expect(rowTitle(rows()[0]!), '按回车后，新会话应该出现在列表第一行，标题去掉首尾空白').toBe(
    '周报',
  );
  expect((input as HTMLInputElement).value, '新建之后输入框应该清空').toBe('');

  await user.type(input, '复盘');
  await user.click(screen.getByRole('button', { name: '新建' }));
  expect(rowTitle(rows()[0]!), '点「新建」按钮也应该新建会话').toBe('复盘');

  await user.type(input, '   {Enter}');
  expect(rows(), '标题只有空白时不应新建会话').toHaveLength(COUNT + 2);
});

test('新建会话、连续切换之后，列表里的会话一个不少，点过的都保持已读', async () => {
  const { user, input } = setup();
  await user.click(rowButton('会话 3：'));
  await user.type(input, '周报{Enter}');
  await user.click(rowButton('会话 6：'));

  const titles = rows().map(rowTitle);
  expect(
    `${titles.length} 个会话，第一行是「${titles[0]}」`,
    '点会话 3、新建「周报」、再点会话 6 之后，列表里应该有 41 个会话，新建的「周报」在第一行。' +
      '「周报」不见了时，检查点击时用的 sessions 是不是旧的（过期闭包：useCallback 依赖为空却读了 sessions，' +
      '或者 memo 的比较函数忽略了 onSelect，行里留着旧的函数）',
  ).toBe('41 个会话，第一行是「周报」');
  expect(unreadOf('会话 3：'), '先点过的会话 3 应该保持已读，不能被后面的点击改回未读').toBe('0');
  expect(unreadOf('会话 6：'), '点过的会话 6 应该是已读').toBe('0');

  await user.click(rowButton('周报'));
  const detail = screen.getByRole('region', { name: '会话详情' });
  expect(
    within(detail).queryByRole('heading')?.textContent,
    '最后点的是「周报」，详情应该显示它',
  ).toBe('周报');
});
