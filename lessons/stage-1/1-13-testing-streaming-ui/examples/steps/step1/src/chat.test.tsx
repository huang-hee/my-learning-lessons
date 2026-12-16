import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test } from 'vitest';
import { ChatPage } from './ChatPage.tsx';
import { readEvents, type SseEvent } from './readEvents.ts';
import { installFakeChatServer, streamOf } from './test-utils/fake-chat-server.ts';

afterEach(() => {
  cleanup();
});

// region unit
describe('readEvents（单元测试）', () => {
  async function collect(body: ReadableStream<Uint8Array>): Promise<SseEvent[]> {
    const events: SseEvent[] = [];
    for await (const event of readEvents(body)) events.push(event);
    return events;
  }

  test('分片切在任何一个字节上，读出的事件都一样', async () => {
    // 每个汉字是 3 个字节，从头到尾每个位置都切一次，总有几刀落在汉字中间
    const bytes = new TextEncoder().encode('data: {"text":"你好"}\n\n: 心跳\n\ndata: [DONE]\n\n');
    const whole = await collect(streamOf(bytes));
    expect(whole.map((event) => event.data)).toEqual(['{"text":"你好"}', '[DONE]']);

    for (let cut = 1; cut < bytes.length; cut += 1) {
      const pieces = await collect(streamOf(bytes.slice(0, cut), bytes.slice(cut)));
      expect(pieces, `在第 ${cut} 个字节处切开`).toEqual(whole);
    }
  });
});
// endregion unit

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

  test.todo('回复一片一片地出现，每一片接在前面的文字后面');
  test.todo('点停止会中断请求，已经显示的文字留着');
  test.todo('点停止不提示出错');
  test.todo('没收到结束标记连接就断了，提示回复不完整，已经收到的文字留着');
});
