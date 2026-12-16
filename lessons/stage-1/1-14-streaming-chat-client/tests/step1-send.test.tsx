import { screen, waitFor } from '@testing-library/react';
import { describe, expect } from 'vitest';
import {
  bodyOf,
  composer,
  countText,
  createRequests,
  expectText,
  openChat,
  quiet,
  reply,
  sendAndStart,
  sendButton,
  sendMessage,
  setupHarness,
  nextRun,
  findButton,
  requirement,
} from './harness.tsx';

setupHarness();

describe('第 1 步 发起任务', () => {
  requirement('发出后立即显示用户的消息，输入框清空，不等服务端返回', async () => {
    const { fake, user } = await openChat();
    fake.respondNext('createRun', { delayMs: 500 });
    await sendMessage(user, '你好呀');
    await expectText('你好呀', '点了发送、服务端还没返回时');
    expect(fake.runs, '这时服务端还没建好任务：消息应在发出时就显示，不等响应').toHaveLength(0);
    expect(composer().value, '发出后输入框应清空').toBe('');
    await nextRun(fake);
    expect(countText('你好呀'), '任务建好后，用户的消息只显示一次').toBe(1);
  });

  requirement('第二轮带上第一轮返回的 session_id', async () => {
    const chat = await openChat();
    const first = await sendAndStart(chat, '第一轮');
    expect(
      bodyOf(createRequests(chat.fake)[0]).session_id ?? null,
      '第一轮还没有会话，请求体里不带 session_id（或者为 null）',
    ).toBeNull();
    reply(first, '好的');
    await waitFor(() =>
      expect(sendButton().disabled, '第一轮的任务结束后，应能发送下一条').toBe(false),
    );
    await sendMessage(chat.user, '第二轮');
    await waitFor(() => expect(createRequests(chat.fake), '应发出第二个任务').toHaveLength(2));
    expect(
      bodyOf(createRequests(chat.fake)[1]).session_id,
      '第二轮应带上第一轮任务返回的 session_id，两轮才在同一个会话里，模型才看得到上文',
    ).toBe(first.sessionId);
  });

  requirement(
    '任务没结束时不能再发：请求还在路上、任务还在执行，再点发送都不会发出新任务',
    async () => {
      const chat = await openChat();
      chat.fake.respondNext('createRun', { delayMs: 400 });
      await sendMessage(chat.user, '第一条');
      // 第一条的请求还在路上，接着输入第二条再点发送
      await sendMessage(chat.user, '第二条');
      const run = await nextRun(chat.fake);
      await quiet(100);
      expect(
        createRequests(chat.fake),
        '第一条的请求还没返回时再点「发送」，不应发出第二个任务：会话同一时间只能有一个未结束的任务',
      ).toHaveLength(1);
      run.start();
      run.delta('还在生成');
      await chat.user.clear(composer());
      await sendMessage(chat.user, '第二条');
      await quiet();
      expect(createRequests(chat.fake), '任务还在执行时点「发送」，不应发出新任务').toHaveLength(1);
      reply(run, '完成');
      await waitFor(() => expect(sendButton().disabled, '任务结束后应能再发').toBe(false));
      await chat.user.clear(composer());
      await sendMessage(chat.user, '第三条');
      await waitFor(() =>
        expect(createRequests(chat.fake), '任务结束后，发送应当恢复正常').toHaveLength(2),
      );
    },
  );

  requirement('空白的输入不发送', async () => {
    const { fake, user } = await openChat();
    await user.click(composer());
    await user.paste('   \n  ');
    if (!sendButton().disabled) await user.click(sendButton());
    await quiet();
    expect(createRequests(fake), '只有空格和换行的输入不应发出任务').toHaveLength(0);
    await user.clear(composer());
    await sendMessage(user, '有内容');
    await waitFor(() => expect(createRequests(fake), '有内容的输入应正常发出').toHaveLength(1));
  });

  requirement('发起任务失败时保留这条消息，点「重试」后发出', async () => {
    const { fake, user } = await openChat();
    fake.respondNext('createRun', { status: 500 });
    await sendMessage(user, '帮我查一下');
    const retry = await findButton('重试', '发起任务失败后');
    await expectText('帮我查一下', '发起任务失败后');
    await user.click(retry);
    const run = await nextRun(fake);
    expect(run.input, '重试应发出同一条消息').toBe('帮我查一下');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '重试' }), '发出成功后不再显示「重试」').toBe(
        null,
      ),
    );
  });

  requirement('重试带同一个 Idempotency-Key，下一条消息换新的键', async () => {
    const chat = await openChat();
    chat.fake.respondNext('createRun', { status: 503 });
    await sendMessage(chat.user, '第一条');
    await chat.user.click(await findButton('重试', '发起任务失败后'));
    const run = await nextRun(chat.fake);
    const [first, retried] = createRequests(chat.fake);
    const key = first?.headers['idempotency-key'];
    expect(key, '发起任务的请求应带 Idempotency-Key 请求头').toBeTruthy();
    expect(
      retried?.headers['idempotency-key'],
      '重试是同一次发送：上次的请求可能已经建好了任务、只是响应丢了，带同一个键服务端才认得出来',
    ).toBe(key);
    run.start();
    reply(run, '收到');
    await waitFor(() => expect(sendButton().disabled, '任务结束后应能再发').toBe(false));
    await sendMessage(chat.user, '第二条');
    await waitFor(() => expect(createRequests(chat.fake), '应发出第二个任务').toHaveLength(3));
    expect(
      createRequests(chat.fake)[2]?.headers['idempotency-key'],
      '新的一条消息要换新的键：同一个键配上不同的内容，服务端会返回 409 idempotency_conflict',
    ).not.toBe(key);
  });
});
