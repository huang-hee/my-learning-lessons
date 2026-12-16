import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, configure, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Profiler } from 'react';
import { afterEach, assert, expect, test, vi } from 'vitest';
import type * as DraftModule from '../solution/src/DraftPanel.tsx';
import type * as InboxModule from '../solution/src/InboxPage.tsx';
import type * as CountModule from '../solution/src/renderCount.ts';
import type * as BadgeModule from '../solution/src/UnreadBadge.tsx';
import type * as TimerModule from '../solution/src/WaitingTimer.tsx';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const load = (name: string) => import(join(target, 'src', name));
const { DraftPanel } = (await load('DraftPanel.tsx')) as typeof DraftModule;
const { WaitingTimer } = (await load('WaitingTimer.tsx')) as typeof TimerModule;
const { UnreadBadge } = (await load('UnreadBadge.tsx')) as typeof BadgeModule;
const { InboxPage } = (await load('InboxPage.tsx')) as typeof InboxModule;
const { renderCount, resetRenderCount } = (await load('renderCount.ts')) as typeof CountModule;

// 查找失败时只保留断言本身的说明，不附带整页 DOM
configure({ getElementError: (message) => new Error(message ?? '') });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('练习 1：切换会话后，输入框里不会带着上一个会话的草稿', async () => {
  const user = userEvent.setup();
  const old = '帮我改得更简洁';
  const textbox = () => screen.getByRole<HTMLTextAreaElement>('textbox');
  // 记下每一次提交后输入框里的内容：先显示旧草稿、再在 effect 里清空，也算没满足
  const shown: string[] = [];
  render(
    <Profiler id="草稿" onRender={() => shown.push(textbox().value)}>
      <DraftPanel
        conversations={[
          { id: 'c1', title: '周报润色' },
          { id: 'c2', title: '面试题整理' },
        ]}
      />
    </Profiler>,
  );
  await user.type(textbox(), old);
  shown.length = 0;
  await user.click(screen.getByRole('button', { name: '面试题整理' }));

  const hint = '同一位置、同一类型的编辑框被复用，state 跟着留了下来。这一条对应补课 R.3';
  if (textbox().value === old) {
    assert.fail(
      `换到「面试题整理」后，输入框里还是上一个会话的草稿：${hint}\n期望：输入框是空的\n实际：「${old}」`,
    );
  }
  if (shown.includes(old)) {
    assert.fail(
      `换到「面试题整理」的那一次渲染，先显示了上一个会话的草稿，之后才被清空：在 effect 里清空草稿会让旧内容闪一下，还多渲染一次。换个 key 让编辑框重建，或者按会话分别存草稿。这一条对应补课 R.3\n期望：切换后的每一次渲染，输入框都是空的\n实际：依次显示 ${shown.map((value) => `「${value}」`).join('、')}`,
    );
  }
});

test('练习 2：等待时间每秒加 1', () => {
  vi.useFakeTimers();
  render(<WaitingTimer />);
  for (let second = 0; second < 3; second += 1) {
    act(() => {
      vi.advanceTimersByTime(1000);
    });
  }
  expect(
    screen.getByText(/已等待/).textContent,
    '过了 3 秒应该显示 3。停在 1，说明计时器的回调一直用着第一次渲染时的 seconds。这一条对应补课 R.4',
  ).toBe('已等待 3 秒');
});

test('练习 2：组件卸载后，计时器停止', () => {
  vi.useFakeTimers();
  const view = render(<WaitingTimer />);
  view.unmount();
  expect(
    vi.getTimerCount(),
    '组件卸载后不应该还有计时器在跑：effect 要返回清掉计时器的清理函数。这一条对应补课 R.4',
  ).toBe(0);
});

test('练习 3：新消息进来的那一次渲染，未读数就跟着变', () => {
  const badge = () => screen.getByText(/未读/).textContent ?? '';
  const shown: string[] = [];
  const first = [{ id: 'm1', read: false }];
  const view = render(
    <Profiler id="未读" onRender={() => shown.push(badge())}>
      <UnreadBadge messages={first} />
    </Profiler>,
  );
  shown.length = 0;
  view.rerender(
    <Profiler id="未读" onRender={() => shown.push(badge())}>
      <UnreadBadge messages={[...first, { id: 'm2', read: false }]} />
    </Profiler>,
  );

  if (badge() !== '未读 2') {
    assert.fail(
      `传进来两条未读消息，应该显示 2：未读数被复制进了 state，只在第一次渲染时算过。这一条对应补课 R.5\n期望：未读 2\n实际：${badge()}`,
    );
  }
  if (shown.some((text) => text !== '未读 2')) {
    assert.fail(
      `新消息进来的那一次渲染还显示旧的未读数，之后才更新：用 effect 把算出来的值同步进 state，会先显示旧值、再多渲染一次。直接在渲染时算。这一条对应补课 R.5\n期望：每一次渲染都显示「未读 2」\n实际：依次显示 ${shown.map((text) => `「${text}」`).join('、')}`,
    );
  }
});

test('练习 4：在备注框里打字时，会话列表不重新渲染，点开会话照常可用', async () => {
  const user = userEvent.setup();
  render(<InboxPage />);
  resetRenderCount();
  await user.type(screen.getByRole('textbox', { name: '给助手的备注' }), '用中文回答');
  expect(
    renderCount(),
    '打了 5 个字，会话列表一次都不应该重新渲染：备注的 state 放在了包含列表的组件里，每打一个字列表都跟着渲染。这一条对应补课 R.7',
  ).toBe(0);

  await user.click(screen.getByRole('button', { name: '旅行计划' }));
  expect(screen.getByText(/当前会话/).textContent, '点了「旅行计划」后，当前会话应该跟着变').toBe(
    '当前会话：旅行计划',
  );
});
