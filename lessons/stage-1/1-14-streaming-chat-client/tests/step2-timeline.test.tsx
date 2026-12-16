import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect } from 'vitest';
import {
  atBottom,
  chatList,
  countText,
  expectText,
  findCard,
  isBefore,
  manyMessages,
  quiet,
  openChat,
  reply,
  scrollListTo,
  sendAndStart,
  sendButton,
  sendMessage,
  settle,
  textElement,
  setupHarness,
  waitForStream,
  nextRun,
  requirement,
} from './harness.tsx';

setupHarness();

describe('第 2 步 时间线', () => {
  requirement('文字和工具调用按事件的先后显示：先说的话、工具卡片、后说的话', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '算一下 1+2');
    run.delta('我先算一下。');
    run.endMessage();
    const callId = run.requestTool('calculator', { expression: '1+2' });
    run.toolCompleted(callId, { value: 3 });
    run.delta('结果是 3。');
    run.endMessage();
    run.complete();
    await expectText('结果是 3。', '任务完成后');
    const card = await findCard('calculator');
    const before = textElement('我先算一下。');
    const after = textElement('结果是 3。');
    expect(isBefore(textElement('算一下 1+2'), before), '用户的消息应排在这一轮回复的前面').toBe(
      true,
    );
    expect(
      isBefore(before, card) && isBefore(card, after),
      '事件的顺序是「我先算一下。」→ 调用 calculator →「结果是 3。」，页面也应按这个顺序显示；' +
        '只按 messages、toolCalls 两个列表分别显示，就丢了它们之间的先后',
    ).toBe(true);
  });

  requirement('同一条回复的多个片段合在一起显示，不同的回复分开显示', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '打个招呼');
    run.delta('你');
    run.delta('好');
    await expectText('你好', '收到同一条回复的两个片段后');
    run.endMessage();
    run.delta('再见');
    run.endMessage();
    run.complete();
    await expectText('再见', '第二条回复到达后');
    expect(
      countText('你好'),
      '「你」「好」是同一条回复（message_id 相同），应合成一条、只显示一次',
    ).toBe(1);
    const first = textElement('你好');
    expect(
      first.contains(textElement('再见')),
      '两条回复的 message_id 不同，应分开显示，不能拼在同一段里',
    ).toBe(false);
  });

  requirement('回复按 Markdown 显示', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '给我一段格式');
    reply(run, '这是**重点**，命令是 `pnpm test`。\n\n- 第一项\n- 第二项');
    const strong = await within(chatList()).findByText('重点');
    expect(strong.tagName, '**重点** 应显示成加粗（strong）').toBe('STRONG');
    expect(within(chatList()).getByText('pnpm test').tagName, '`pnpm test` 应显示成行内代码').toBe(
      'CODE',
    );
    expect(within(chatList()).getByText('第一项').tagName, '「- 第一项」应显示成列表项').toBe('LI');
  });

  requirement('多轮对话按顺序排列，发出新一轮后上一轮的回复还在', async () => {
    const chat = await openChat();
    const first = await sendAndStart(chat, '第一个问题');
    reply(first, '第一个回答');
    await expectText('第一个回答', '第一轮完成后');
    await waitFor(() => expect(sendButton().disabled, '第一轮结束后应能发送').toBe(false));
    await sendMessage(chat.user, '第二个问题');
    const second = await nextRun(chat.fake);
    await waitForStream(second);
    second.start();
    second.delta('第二个回答');
    await expectText('第二个回答', '第二轮开始生成后');
    const order = ['第一个问题', '第一个回答', '第二个问题', '第二个回答'];
    for (const text of order) {
      expect(
        countText(text),
        `「${text}」应显示一次；事件流换到新任务后，上一轮的回复要留在页面上`,
      ).toBe(1);
    }
    const elements = order.map(textElement);
    expect(
      elements.every((element, index) => index === 0 || isBefore(elements[index - 1]!, element)),
      `页面上的顺序应为：${order.join(' → ')}`,
    ).toBe(true);
  });

  requirement('重复投递、当前状态下不该出现的事件，不影响显示', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '你好');
    run.delta('一');
    run.delta('二');
    await expectText('一二', '收到两个片段后');
    run.redeliver(2);
    run.redeliver(3);
    // 任务没有在等确认，确认结果这时不该出现：1.9 的 reduceRun 会忽略它
    run.emit('tool.approval_resolved', {
      call_id: 'call_unexpected',
      decision: 'approve',
      arguments: {},
    });
    run.delta('三');
    run.endMessage();
    run.complete();
    await expectText('一二三', '任务完成后');
    expect(countText('一二三'), '重复投递的片段不应让文字重复').toBe(1);
    expect(
      screen.queryByRole('region', { name: /^工具调用/ }),
      '不该出现的确认结果应被忽略，不能在时间线上多出一张卡片',
    ).toBe(null);
  });

  requirement('生成过程中往上翻看历史，不会被拉回底部', async () => {
    const chat = await openChat({ viewport: 600 });
    const run = await sendAndStart(chat, '写长一点');
    manyMessages(run, 15);
    await expectText('第 15 段', '收到 15 段回复后');
    await settle();
    expect(atBottom(chatList()), '生成时应跟着滚到底部').toBe(true);
    await scrollListTo(0);
    run.delta('新的片段');
    manyMessages(run, 3, '新');
    // 新内容在视口下方，虚拟列表不渲染它，等它们到达
    await quiet();
    await settle();
    expect(chatList().scrollTop, '用户往上翻看时，新内容到达不应把滚动位置拉回底部').toBe(0);
  });
});
