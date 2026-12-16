import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect } from 'vitest';
import {
  approvalRequests,
  atBottom,
  bodyOf,
  cardButton,
  chatList,
  composer,
  expectCardLabel,
  expectText,
  findCard,
  manyMessages,
  openChat,
  quiet,
  scrollListTo,
  sendAndStart,
  settle,
  setupHarness,
  requirement,
  fail,
} from './harness.tsx';

setupHarness();

const NOTE = { title: '购物清单', content: '牛奶、鸡蛋' };
const card = () => screen.getByRole('region', { name: '工具调用 save_note' });

/** 发一条消息，任务停在等待确认 save_note 上；before 段文字先把对话记录撑长 */
async function waitingApproval(options: { viewport?: number; before?: number } = {}) {
  const chat = await openChat(options.viewport === undefined ? {} : { viewport: options.viewport });
  const run = await sendAndStart(chat, '帮我记一下');
  if (options.before !== undefined) manyMessages(run, options.before);
  const callId = run.requireApproval('save_note', NOTE);
  await findCard('save_note');
  await expectCardLabel(card, '等待确认', '收到 tool.approval_required 后');
  return { ...chat, run, callId };
}

describe('第 3 步 工具确认', () => {
  requirement('在卡片上批准、拒绝，决定发给服务端，卡片随后续事件更新', async () => {
    const { fake, user, run, callId } = await waitingApproval();
    await user.click(cardButton(card(), '批准'));
    await waitFor(() =>
      expect(run.decisions[0]?.decision, '点「批准」后服务端应收到 approve').toBe('approve'),
    );
    expect(approvalRequests(fake)[0]?.path, '确认请求应发给当前这个任务的这个工具调用').toBe(
      `/v1/runs/${run.id}/approvals/${callId}`,
    );
    run.toolCompleted(callId, { note_id: 'note_1' });
    await expectCardLabel(card, '成功', '工具执行完成后');

    const second = run.requireApproval('save_note', { title: '待办', content: '交周报' });
    const secondCard = () => screen.getAllByRole('region', { name: '工具调用 save_note' })[1]!;
    await waitFor(() =>
      expect(
        screen.getAllByRole('region', { name: '工具调用 save_note' }),
        '第二个工具调用应是一张新卡片',
      ).toHaveLength(2),
    );
    await user.click(cardButton(secondCard(), '拒绝'));
    await waitFor(() =>
      expect(run.decisions[1]?.decision, '点「拒绝」后服务端应收到 reject').toBe('reject'),
    );
    run.toolFailed(second, 'tool_rejected', '用户拒绝了');
    await expectCardLabel(secondCard, '已拒绝', '拒绝之后');
  });

  requirement('改了参数再批准，服务端收到改过的完整参数', async () => {
    const { fake, user } = await waitingApproval();
    await user.click(cardButton(card(), '修改参数'));
    const title = within(card()).getByRole('textbox', { name: 'title' });
    await user.clear(title);
    await user.type(title, '周末采购');
    await user.click(cardButton(card(), '批准'));
    await waitFor(() => expect(approvalRequests(fake), '应发出确认请求').toHaveLength(1));
    expect(
      bodyOf(approvalRequests(fake)[0]).arguments,
      '批准时带上完整的参数：改过的 title，加上没改的 content',
    ).toEqual({ title: '周末采购', content: '牛奶、鸡蛋' });
  });

  requirement('提交期间不能重复提交', async () => {
    const { fake, user } = await waitingApproval();
    fake.respondNext('approve', { delayMs: 300 });
    await user.click(cardButton(card(), '批准'));
    await user.click(cardButton(card(), '批准'));
    await user.click(cardButton(card(), '拒绝'));
    await quiet(500);
    expect(
      approvalRequests(fake),
      '第一个决定还没有响应时，再点「批准」「拒绝」都不应发出请求',
    ).toHaveLength(1);
  });

  requirement('卡片滚出视口再滚回来，改到一半的参数还在', async () => {
    const { user } = await waitingApproval({ viewport: 600, before: 15 });
    await settle();
    await user.click(cardButton(card(), '修改参数'));
    const title = within(card()).getByRole('textbox', { name: 'title' });
    await user.clear(title);
    await user.type(title, '改到一半');
    // 焦点离开卡片，再把卡片滚出视口
    await user.click(composer());
    await scrollListTo(0);
    await scrollListTo(100_000);
    const again = await findCard('save_note');
    const field = within(again).queryByRole('textbox', { name: 'title' });
    expect(
      (field as HTMLInputElement | null)?.value ?? '（参数输入框不见了，卡片回到了没在修改的样子）',
      '虚拟列表会卸载视口外的项，卡片里的 state 随之丢失：等待确认的卡片要一直挂载，或者把改到一半的参数存到卡片外面',
    ).toBe('改到一半');
  });

  requirement('焦点在卡片里时把卡片滚出视口，焦点不会丢到 body', async () => {
    const { user } = await waitingApproval({ viewport: 600, before: 15 });
    await settle();
    await user.click(cardButton(card(), '修改参数'));
    const title = within(card()).getByRole('textbox', { name: 'title' });
    await user.click(title);
    await scrollListTo(0);
    if (document.activeElement !== title || !title.isConnected) {
      fail(
        '焦点所在的元素被卸载时，焦点会落到 body：键盘用户的位置丢了，接着打的字也没地方去',
        '焦点还在参数输入框里',
        document.activeElement === document.body
          ? '焦点在 body 上'
          : `焦点在 ${document.activeElement?.tagName ?? '（无）'} 上`,
      );
    }
  });

  requirement('不在底部时出现等待确认的工具，给出可以点的提示，点了回到卡片', async () => {
    const chat = await openChat({ viewport: 600 });
    const run = await sendAndStart(chat, '帮我记一下');
    manyMessages(run, 15);
    await expectText('第 15 段', '收到 15 段回复后');
    await settle();
    await scrollListTo(0);
    run.requireApproval('save_note', NOTE);
    const hint = await screen
      .findByRole('button', { name: /确认/ }, { timeout: 4000 })
      .catch(() => null);
    if (hint === null) {
      fail(
        '用户往上翻看时出现了需要确认的工具调用，任务在等用户，应给出写着「确认」的按钮',
        '有一个名字里带「确认」的按钮',
        `没有找到；页面上的按钮：${screen
          .queryAllByRole('button')
          .map((button) => `「${button.textContent ?? ''}」`)
          .join('')}`,
      );
    }
    await chat.user.click(hint);
    await settle();
    expect(atBottom(chatList()), '点了提示应回到底部').toBe(true);
    await expectCardLabel(card, '等待确认', '回到底部后');
  });
});
