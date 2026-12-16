import { screen, waitFor } from '@testing-library/react';
import { describe, expect } from 'vitest';
import {
  approvalRequests,
  bodyOf,
  cardButton,
  countText,
  createRequests,
  eventRequests,
  expectCardLabel,
  expectText,
  findCard,
  openChat,
  quiet,
  sendAndStart,
  sendMessage,
  setupHarness,
  nextRun,
  RECONNECT_TIMEOUT,
  findButton,
  requirement,
  fail,
} from './harness.tsx';

setupHarness();

/** 页面上所有「状态」区域（role="status"）的文字 */
function statusText(): string {
  return screen
    .queryAllByRole('status')
    .map((element) => element.textContent ?? '')
    .join(' | ');
}

/** 状态区域应写着「等待确认」 */
function expectWaitingStatus(why: string) {
  const text = statusText();
  if (!text.includes('等待确认')) {
    fail(
      why,
      '状态区域（role="status"）里有「等待确认」',
      text.trim() === '' ? '状态区域是空的或者没有' : text,
    );
  }
}

function reconnecting(): boolean {
  return countText(/正在重连/) > 0;
}

describe('第 4 步 停止、断线与出错', () => {
  requirement('点「停止」后显示「已停止」，已经收到的文字保留', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '写一首长诗');
    run.delta('床前明月光，');
    await expectText('床前明月光，', '收到第一段后');
    await chat.user.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() =>
      expect(
        chat.fake.requests.some((request) => request.path === `/v1/runs/${run.id}/cancel`),
        '点「停止」应调用 POST /v1/runs/{run_id}/cancel：只断开连接的话，服务端会继续执行',
      ).toBe(true),
    );
    await expectText('已停止', '收到 run.cancelled 后');
    expect(countText('床前明月光，'), '停止前已经收到的文字应保留').toBe(1);
    expect(screen.queryByRole('button', { name: '停止' }), '任务结束后不再显示「停止」').toBe(null);
  });

  requirement('断线时显示正在重连，恢复后文字不重复、不缺', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '讲个故事');
    run.delta('从前');
    await expectText('从前', '收到第一段后');
    // 下一个事件发出后断开；重连请求晚一点才得到响应，好看清「重连中」
    run.cutAfter(run.events.length + 1);
    chat.fake.respondNext('events', { delayMs: 600 });
    run.delta('有座山，');
    run.delta('山里有座庙。'); // 断线期间写入的事件，重连后要补上
    await waitFor(() =>
      expect(reconnecting(), '连接断开、正在重连时，页面上应有「正在重连」的提示').toBe(true),
    );
    await waitFor(
      () =>
        expect(countText('从前有座山，山里有座庙。'), '重连之后，断线前后的文字应连成一段').toBe(1),
      RECONNECT_TIMEOUT,
    );
    await waitFor(
      () => expect(reconnecting(), '重连成功后「正在重连」的提示应消失').toBe(false),
      RECONNECT_TIMEOUT,
    );
    expect(countText('从前有座山，山里有座庙。'), '补齐的文字只显示一次').toBe(1);
    expect(
      eventRequests(chat.fake).at(-1)?.headers['last-event-id'],
      '重连时应带上最后的序号',
    ).toBe(String(run.events.length - 1));
  });

  requirement('任务失败时按错误码说明原因', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '你好');
    run.fail('llm_rate_limited', 'rate limited', { retry_after: 3 });
    await expectText(
      '模型请求太频繁，3 秒后可以重新发送',
      '收到 run.failed（llm_rate_limited，retry_after 为 3）后，按 runErrors.ts 的 describeRunError',
    );
  });

  requirement('失败后点「重新发送」，用同样的内容发起新任务，换新的幂等键', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '再试一次');
    run.fail('llm_error', '模型服务出错');
    await chat.user.click(await findButton('重新发送', '任务失败（run.failed）后'));
    await waitFor(() => expect(createRequests(chat.fake), '应发出一个新任务').toHaveLength(2));
    const [first, again] = createRequests(chat.fake);
    expect(bodyOf(again).input, '重新发送的内容应和失败的那条相同').toBe('再试一次');
    expect(bodyOf(again).session_id, '重新发送应留在同一个会话里').toBe(run.sessionId);
    expect(
      again?.headers['idempotency-key'],
      '重新发送是一次新的发送，要换新的幂等键：带旧键时服务端返回原来那个失败的任务（200），不会重新执行',
    ).not.toBe(first?.headers['idempotency-key']);
    await nextRun(chat.fake);
  });

  requirement('登录失效（401）时给出提示，不再重连', async () => {
    const chat = await openChat();
    chat.fake.respondNext('events', { status: 401, times: 5 });
    await sendMessage(chat.user, '你好');
    await nextRun(chat.fake);
    await waitFor(() =>
      expect(
        screen.queryAllByRole('alert').some((element) => /401/.test(element.textContent ?? '')),
        '事件流返回 401 时，应有一条提示（role="alert"）告诉用户出了什么错，带上 401',
      ).toBe(true),
    );
    // 默认的重连退避是 0.5～1 秒：等过这段时间，确认没有再连
    await quiet(1200);
    expect(eventRequests(chat.fake), '401 重连多少次结果都一样，不应重试').toHaveLength(1);
    expect(reconnecting(), '不再重连时，不应显示「正在重连」').toBe(false);
  });

  requirement('断线重连时，重连提示和任务状态分开显示，确认和停止照常可用', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '帮我记一下');
    run.requireApproval('save_note', { title: '购物清单', content: '牛奶' });
    const card = () => screen.getByRole('region', { name: '工具调用 save_note' });
    await findCard('save_note');
    await expectCardLabel(card, '等待确认', '收到 tool.approval_required 后');
    await waitFor(() =>
      expectWaitingStatus('任务等待确认时，输入框上方的状态行应写着「等待确认」'),
    );
    chat.fake.respondNext('events', { delayMs: 1500 });
    run.disconnect();
    await waitFor(() => expect(reconnecting(), '断线后应提示正在重连').toBe(true));
    expectWaitingStatus(
      '重连期间任务仍在服务端等待确认：任务状态和重连提示是两件事，不能用重连提示替换掉任务状态',
    );
    expect(
      screen.queryByRole('button', { name: '停止' }),
      '重连期间仍可以停止任务：取消是单独的请求，不走事件流',
    ).not.toBe(null);
    await chat.user.click(cardButton(card(), '批准'));
    await waitFor(() =>
      expect(
        approvalRequests(chat.fake),
        '重连期间仍可以批准：确认是单独的请求，不走事件流',
      ).toHaveLength(1),
    );
    await waitFor(
      () => expect(reconnecting(), '重连成功后提示应消失').toBe(false),
      RECONNECT_TIMEOUT,
    );
  });
});
