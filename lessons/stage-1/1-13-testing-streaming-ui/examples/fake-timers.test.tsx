import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { ChatPage } from '../solution/src/ChatPage.tsx';
import { installFakeChatServer } from '../solution/src/test-utils/fake-chat-server.ts';
import { lastReply } from './chat-page.ts';

/** 假时钟和流式界面一起用：哪些会卡住，怎么配置才能用。示例配置里超时是 1 秒 */
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

/** 不经过 user-event、直接触发事件发送问题，把 user-event 的影响排除在外 */
function sendWithFireEvent() {
  fireEvent.change(screen.getByLabelText('输入问题'), { target: { value: '你好' } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
}

// region user-event
test('① 开了假时钟，user-event 的输入卡住', async () => {
  vi.useFakeTimers();
  installFakeChatServer();
  render(<ChatPage />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('输入问题'), '你好');
});
// endregion user-event

// region find-by
test('② 开了假时钟，页面已经更新，findBy 还是不返回', async () => {
  vi.useFakeTimers();
  const server = installFakeChatServer();
  render(<ChatPage />);
  sendWithFireEvent();
  const request = server.latest();
  request.open();
  request.text('你好');
  expect(await screen.findByText('你好', { selector: 'p' })).toBeTruthy();
});
// endregion find-by

// region advance
test('③ 让假时钟跟着真实时间走，user-event 也用它推进', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const server = installFakeChatServer();
  render(<ChatPage />);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.type(screen.getByLabelText('输入问题'), '你好');
  await user.click(screen.getByRole('button', { name: '发送' }));
  const request = server.latest();
  request.open();
  request.text('你好');
  expect(await screen.findByText('你好', { selector: 'p' })).toBeTruthy();
  expect(lastReply()).toBe('你好');
});
// endregion advance
