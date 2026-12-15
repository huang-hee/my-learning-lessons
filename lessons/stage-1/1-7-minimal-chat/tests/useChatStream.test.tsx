import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, configure, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type * as HookModule from '../solution/src/useChatStream.ts';
import { installFakeChatServer, type FakeChatRequest } from './fake-chat-server.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { useChatStream } = (await import(
  join(target, 'src', 'useChatStream.ts')
)) as typeof HookModule;

// 这里测的是 Hook，页面结构与判题无关：waitFor 超时时只保留断言本身的说明，不附带整页 DOM
configure({ getElementError: (message) => new Error(message ?? '') });

afterEach(() => {
  cleanup();
});

type Hook = ReturnType<typeof renderHook<HookModule.ChatStream, unknown>>;

function reply(hook: Hook): string {
  const last = hook.result.current.messages.at(-1);
  return last?.role === 'assistant' ? last.content : '';
}

/** 在 act 里操作假服务器，再让出一轮事件循环，让被测代码读到这一片。 */
async function serve(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** 渲染 Hook、发出第一个问题，返回发出的请求。 */
async function startChat(question = '你好') {
  const server = installFakeChatServer();
  const hook = renderHook(() => useChatStream());
  act(() => hook.result.current.send(question));
  await waitFor(() =>
    expect(server.requests, '调用 send 后应该向 /api/chat 发出请求').toHaveLength(1),
  );
  return { server, hook, request: server.requests[0]! };
}

async function streamText(hook: Hook, request: FakeChatRequest, pieces: string[], before = '') {
  let expected = before;
  for (const piece of pieces) {
    await serve(() => request.text(piece));
    expected += piece;
    await waitFor(() =>
      expect(reply(hook), `收到「${piece}」这一片后，它应该接在已显示的文字后面`).toBe(expected),
    );
  }
}

test('发送后文字分多次追加，不是一次性出现', async () => {
  const { hook, request } = await startChat();
  await serve(() => request.open());
  expect(hook.result.current.status, '响应开始后状态应为 streaming').toBe('streaming');

  // 每发一片就检查一次：一次性显示的实现在 [DONE] 之前看不到任何文字
  await streamText(hook, request, ['你好', '，我是', '模拟模型。']);

  await serve(() => request.done());
  await waitFor(() =>
    expect(hook.result.current.status, '收到 [DONE] 后状态应回到 idle').toBe('idle'),
  );
  expect(reply(hook)).toBe('你好，我是模拟模型。');
});

test('停止生成会真正中断网络请求，已收到的文字保留，状态回到 idle', async () => {
  const { server, hook, request } = await startChat();
  await serve(() => {
    request.open();
    request.text('说到一半');
  });

  act(() => hook.result.current.stop());
  expect(
    request.aborted,
    '停止后，发出去的请求应该被中断（把 AbortController 的 signal 传给 fetch 并调用 abort）',
  ).toBe(true);
  await serve(() => {});
  expect(hook.result.current.status, '停止不是出错，状态应回到 idle').toBe('idle');
  expect(hook.result.current.error, '停止后不应该显示错误').toBeNull();
  expect(reply(hook), '停止前已经收到的文字应该保留').toBe('说到一半');

  act(() => hook.result.current.send('下一个问题'));
  await waitFor(() => expect(server.requests, '停止后应该能继续发送下一个问题').toHaveLength(2));
});

test('服务端返回 500 时进入 error，可以用同一个问题重试', async () => {
  const question = '天为什么是蓝的';
  const { server, hook, request } = await startChat(question);
  await serve(() => request.fail(500));

  await waitFor(() =>
    expect(hook.result.current.status, '服务端返回 500 后状态应为 error').toBe('error'),
  );
  expect(hook.result.current.error ?? '', '错误说明里应该带上状态码 500').toContain('500');

  act(() => hook.result.current.retry());
  await waitFor(() => expect(server.requests, '调用 retry 后应该重新发出请求').toHaveLength(2));
  const again = server.requests[1]!;
  const askedTimes = again.messages.filter((message) => message.content === question).length;
  expect(again.messages.at(-1), '重试请求的最后一条消息应该还是原来的问题').toEqual({
    role: 'user',
    content: question,
  });
  expect(askedTimes, '重试请求里这个问题只应出现一次，不能重复添加').toBe(1);

  await serve(() => {
    again.open();
    again.text('因为瑞利散射。');
    again.done();
  });
  await waitFor(() => expect(hook.result.current.status, '重试成功后状态应回到 idle').toBe('idle'));
  expect(hook.result.current.error, '重试成功后不应该再显示错误').toBeNull();
  expect(reply(hook)).toBe('因为瑞利散射。');
  const userMessages = hook.result.current.messages.filter((message) => message.role === 'user');
  expect(userMessages.length, '重试不应该在对话里重复添加同一个问题').toBe(1);
});

test('流在结束标记之前断开时进入 error，已收到的文字保留', async () => {
  // 服务端正常关闭了连接，但没有发 [DONE]
  const first = await startChat();
  await serve(() => {
    first.request.open();
    first.request.text('说到一半');
  });
  await serve(() => first.request.cut());
  await waitFor(() =>
    expect(first.hook.result.current.status, '没收到 [DONE] 流就结束了，状态应为 error').toBe(
      'error',
    ),
  );
  expect(reply(first.hook), '断开前收到的文字应该保留').toBe('说到一半');
  expect(first.hook.result.current.error, '应该有给用户看的错误说明').toBeTruthy();
  cleanup();

  // 网络中途出错，读取时抛出异常
  const second = await startChat();
  await serve(() => {
    second.request.open();
    second.request.text('也说到一半');
  });
  await serve(() => second.request.breakConnection());
  await waitFor(() =>
    expect(second.hook.result.current.status, '读取过程中网络出错，状态应为 error').toBe('error'),
  );
  expect(reply(second.hook), '出错前收到的文字应该保留').toBe('也说到一半');
});

test('正在生成时再次发送不会产生第二个请求', async () => {
  const { server, hook, request } = await startChat();
  await serve(() => {
    request.open();
    request.text('正在回答');
  });
  act(() => hook.result.current.send('又一个问题'));
  await serve(() => {});
  expect(server.requests, '正在生成时再次发送，不应该发出新的请求').toHaveLength(1);
  cleanup();

  // 同一个事件里连续调用两次（比如快速双击），第二次读到的 state 还是旧的
  const rapid = installFakeChatServer();
  const another = renderHook(() => useChatStream());
  act(() => {
    another.result.current.send('第一次');
    another.result.current.send('第二次');
  });
  await serve(() => {});
  expect(rapid.requests, '同一时刻连续发送两次，也只应该发出一个请求').toHaveLength(1);
});

test('组件卸载时中断请求', async () => {
  const streaming = await startChat();
  await serve(() => {
    streaming.request.open();
    streaming.request.text('正在回答');
  });
  streaming.hook.unmount();
  expect(streaming.request.aborted, '流式读取过程中组件卸载，请求应该被中断').toBe(true);

  // 响应还没回来就卸载
  const waiting = await startChat();
  waiting.hook.unmount();
  expect(waiting.request.aborted, '等待响应时组件卸载，请求也应该被中断').toBe(true);
});

test('追加文字不依赖过期闭包', async () => {
  const { server, hook, request } = await startChat('第一个问题');
  await serve(() => request.open());
  // 每一片都在单独的一轮事件循环里到达，中间会重新渲染：
  // 拿发送那一刻的 messages 去拼接，后一片就会覆盖前一片
  for (const piece of ['一', '二', '三']) await serve(() => request.text(piece));
  await serve(() => request.done());
  await waitFor(() => expect(hook.result.current.status).toBe('idle'));
  expect(reply(hook), '每一片都应该接在前面的文字后面').toBe('一二三');

  act(() => hook.result.current.send('第二个问题'));
  await waitFor(() => expect(server.requests).toHaveLength(2));
  const second = server.requests[1]!;
  expect(second.messages, '第二次请求要带上完整的对话历史，不能用旧的（空的）列表').toEqual([
    { role: 'user', content: '第一个问题' },
    { role: 'assistant', content: '一二三' },
    { role: 'user', content: '第二个问题' },
  ]);

  await serve(() => second.open());
  for (const piece of ['四', '五']) await serve(() => second.text(piece));
  await serve(() => second.done());
  await waitFor(() => expect(hook.result.current.status).toBe('idle'));
  expect(
    hook.result.current.messages.map((message) => message.content),
    '两轮对话后，前一轮的问答应该都还在',
  ).toEqual(['第一个问题', '一二三', '第二个问题', '四五']);
});
