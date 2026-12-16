import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { ChatPage } from '../solution/src/ChatPage.tsx';
import { installFakeChatServer } from '../solution/src/test-utils/fake-chat-server.ts';
import { lastReply } from './chat-page.ts';

/** 两种「等页面更新」的写法，结果一样，区别在控制台：运行时看有没有 act 警告 */

// region act-environment
// React 只在这个全局变量为 true 时检查更新有没有包在 act 里。Testing Library 在测试框架提供全局
// beforeAll 时（Jest，或开了 globals 的 Vitest）自动打开它；课程的 Vitest 配置没开 globals，这里手动打开
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// endregion act-environment

afterEach(() => {
  cleanup();
});

async function startReply() {
  const server = installFakeChatServer();
  const user = userEvent.setup();
  render(<ChatPage />);
  await user.type(screen.getByLabelText('输入问题'), '你好');
  await user.click(screen.getByRole('button', { name: '发送' }));
  const request = server.latest();
  request.open();
  return request;
}

// region sleep
test('① 发一片，睡 20 毫秒再看', async () => {
  const request = await startReply();
  request.text('你好');
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(lastReply()).toBe('你好');
});
// endregion sleep

// region wait-for
test('② 发一片，用 waitFor 等页面变成期望的样子', async () => {
  const request = await startReply();
  request.text('你好');
  await waitFor(() => expect(lastReply()).toBe('你好'));
});
// endregion wait-for
