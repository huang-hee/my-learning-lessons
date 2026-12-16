import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test } from 'vitest';
import { ChatPage } from './ChatPage.tsx';
import { installFakeChatServer } from './test-utils/fake-chat-server.ts';

afterEach(() => {
  cleanup();
});

// region todo-unit
describe('readEvents（单元测试）', () => {
  test.todo('分片切在任何一个字节上，读出的事件都一样');
});
// endregion todo-unit

// region helpers
/** 渲染对话页、换上假服务，返回操作页面和控制服务端的两个把手 */
function setup() {
  const server = installFakeChatServer();
  const user = userEvent.setup();
  render(<ChatPage />);
  return { server, user };
}

/** 像用户一样输入问题、点发送 */
async function ask(user: UserEvent, question: string) {
  await user.type(screen.getByLabelText('输入问题'), question);
  await user.click(screen.getByRole('button', { name: '发送' }));
}
// endregion helpers

describe('对话页（组件测试）', () => {
  // region example
  test('服务端返回 500 时显示错误说明和重试按钮', async () => {
    const { server, user } = setup();
    await ask(user, '你好');

    server.latest().fail(500);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('500');
    expect(within(alert).getByRole('button', { name: '重试' })).toBeTruthy();
  });
  // endregion example

  // region todo-component
  // 按课文「动手写」把下面的占位一个个改成真正的测试
  test.todo('回复一片一片地出现，每一片接在前面的文字后面');
  test.todo('点停止会中断请求，已经显示的文字留着');
  test.todo('点停止不提示出错');
  test.todo('没收到结束标记连接就断了，提示回复不完整，已经收到的文字留着');
  // endregion todo-component
});
