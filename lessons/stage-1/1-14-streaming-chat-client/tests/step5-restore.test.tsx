import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect } from 'vitest';
import {
  approvalRequests,
  bodyOf,
  cardButton,
  chatList,
  countText,
  createRequests,
  expectCardLabel,
  expectText,
  findCard,
  isBefore,
  openChat,
  quiet,
  reply,
  sendAndStart,
  sendButton,
  sendMessage,
  settle,
  textElement,
  setupHarness,
  waitForStream,
  type Chat,
  nextRun,
  requirement,
  fail,
} from './harness.tsx';

setupHarness();

/** 在页面上聊完一轮：发出问题、收到回答、任务完成 */
async function completeTurn(chat: Chat, question: string, answer: string) {
  const run = await sendAndStart(chat, question);
  reply(run, answer);
  await expectText(answer, `「${question}」这一轮完成后`);
  await waitFor(() => expect(sendButton().disabled, '一轮结束后应能发送下一条').toBe(false));
  return run;
}

async function startTurn(chat: Chat, question: string) {
  await sendMessage(chat.user, question);
  const run = await nextRun(chat.fake);
  await waitForStream(run);
  run.start();
  return run;
}

function inOrder(texts: string[]): boolean {
  const elements = texts.map(textElement);
  return elements.every((element, index) => index === 0 || isBefore(elements[index - 1]!, element));
}

describe('第 5 步 刷新恢复与长会话', () => {
  requirement('刷新后显示全部历史和进行中的任务，接着往下收', async () => {
    const chat = await openChat();
    await completeTurn(chat, '第一个问题', '第一个回答');
    const run = await startTurn(chat, '第二个问题');
    run.delta('第二个回答写到');
    await expectText('第二个回答写到', '第二轮生成中');
    chat.refresh();
    await expectText('第一个回答', '刷新以后，之前的对话');
    await expectText('第二个回答写到', '刷新以后，进行中的任务已经收到的文字');
    expect(
      inOrder(['第一个问题', '第一个回答', '第二个问题', '第二个回答写到']),
      '刷新后的顺序应和刷新前一样：第一个问题 → 第一个回答 → 第二个问题 → 第二个回答写到',
    ).toBe(true);
    run.delta('一半');
    await expectText('第二个回答写到一半', '刷新后，进行中的任务继续生成的文字');
  });

  requirement('历史和当前任务的消息不重复', async () => {
    const chat = await openChat();
    await completeTurn(chat, '第一个问题', '第一个回答');
    const run = await startTurn(chat, '第二个问题');
    run.delta('我先记下来。');
    run.endMessage(); // 这段回复已经写进会话消息，也在当前任务的事件里
    run.requireApproval('save_note', { title: '清单', content: '牛奶' });
    await findCard('save_note');
    chat.refresh();
    await findCard('save_note');
    await expectText('我先记下来。', '刷新以后');
    for (const text of ['第一个问题', '第一个回答', '第二个问题', '我先记下来。']) {
      expect(
        countText(text),
        `「${text}」应只显示一次：最后一个任务的消息既在会话消息里，又会从它的事件流补齐，只能用一边`,
      ).toBe(1);
    }
    expect(
      screen.getAllByRole('region', { name: '工具调用 save_note' }),
      '等待确认的工具卡片只应有一张',
    ).toHaveLength(1);
  });

  requirement('刷新后，等待确认的卡片可以接着操作', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '帮我记一下');
    const callId = run.requireApproval('save_note', { title: '清单', content: '牛奶' });
    await findCard('save_note');
    chat.refresh();
    const card = () => screen.getByRole('region', { name: '工具调用 save_note' });
    await findCard('save_note');
    await expectCardLabel(card, '等待确认', '刷新以后');
    await chat.user.click(cardButton(card(), '批准'));
    await waitFor(() =>
      expect(
        approvalRequests(chat.fake)[0]?.path,
        '刷新后点「批准」，应发给这个任务的这个工具调用',
      ).toBe(`/v1/runs/${run.id}/approvals/${callId}`),
    );
    run.toolCompleted(callId, { note_id: 'note_1' });
    await expectCardLabel(card, '成功', '工具执行完成后');
  });

  requirement('刷新后接着发下一轮，还在原来的会话里', async () => {
    const chat = await openChat();
    const first = await completeTurn(chat, '第一个问题', '第一个回答');
    chat.refresh();
    await expectText('第一个回答', '刷新以后');
    await waitFor(() => expect(sendButton().disabled, '恢复完成后应能发送').toBe(false));
    await sendMessage(chat.user, '接着问');
    await waitFor(() => expect(createRequests(chat.fake), '应发出新任务').toHaveLength(2));
    expect(
      bodyOf(createRequests(chat.fake)[1]).session_id,
      '刷新后发出的消息应带上原来的 session_id',
    ).toBe(first.sessionId);
  });

  requirement('会话已经不存在时，清掉本地记录，从新会话开始', async () => {
    const chat = await openChat();
    const first = await completeTurn(chat, '第一个问题', '第一个回答');
    chat.fake.respondNext('messages', { status: 404 });
    chat.refresh();
    await quiet();
    expect(countText('第一个回答'), '会话不存在时不应显示旧的内容').toBe(0);
    const stored = [sessionStorage, localStorage].flatMap((storage) =>
      Object.keys(storage).map((key) => storage.getItem(key) ?? ''),
    );
    expect(
      stored.some((value) => value.includes(first.sessionId)),
      '会话不存在（404）时应清掉本地记下的会话 id，不然每次刷新都会再撞一次 404',
    ).toBe(false);
    await waitFor(() => expect(sendButton().disabled, '应能发送新消息').toBe(false));
    await sendMessage(chat.user, '重新开始');
    await waitFor(() => expect(createRequests(chat.fake), '应发出新任务').toHaveLength(2));
    expect(
      bodyOf(createRequests(chat.fake)[1]).session_id ?? null,
      '旧会话已经不在了，新消息不带 session_id，让服务端新建会话',
    ).toBeNull();
  });

  requirement('500 条消息的长会话，刷新后只渲染看得见的部分', async () => {
    const chat = await openChat({ viewport: 600 });
    const first = await completeTurn(chat, '问题 1', '回答 1');
    for (let index = 2; index <= 250; index += 1) {
      const run = chat.fake.createRun(`问题 ${index}`, first.sessionId);
      run.start();
      reply(run, `回答 ${index}`);
    }
    chat.refresh();
    await expectText('回答 250', '刷新以后，最新的一条');
    await settle();
    const rendered = within(chatList()).queryAllByText(/^(问题|回答) \d+$/).length;
    if (rendered > 40) {
      fail(
        '会话里有 500 条消息，视口只放得下 8 条：应只渲染看得见的和上下缓冲的几十条，用虚拟列表显示对话记录',
        '渲染的消息不超过 40 条',
        `渲染了 ${rendered} 条`,
      );
    }
    expect(countText('问题 1'), '最早的消息在视口外，不应渲染').toBe(0);
  });
});
