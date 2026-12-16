import { act, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect } from 'vitest';
import {
  bodyOf,
  composer,
  createRequests,
  expectText,
  openChat,
  quiet,
  sendAndStart,
  setupHarness,
  requirement,
} from './harness.tsx';

setupHarness();

/** 读屏软件会朗读的区域：aria-live 不是 off 的元素，以及自带朗读的几种角色 */
const LIVE = '[aria-live]:not([aria-live="off"]), [role="status"], [role="log"], [role="alert"]';

/** 记下每次页面变化后，所有朗读区域里的文字 */
function recordAnnouncements() {
  const snapshots: string[] = [];
  const take = () => {
    const text = [...document.querySelectorAll(LIVE)]
      .map((element) => element.textContent ?? '')
      .join(' | ');
    if (snapshots.at(-1) !== text) snapshots.push(text);
  };
  const observer = new MutationObserver(take);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  take();
  return { snapshots, stop: () => observer.disconnect() };
}

describe('第 6 步 键盘与读屏', () => {
  requirement('Enter 发送，Shift+Enter 换行', async () => {
    const { fake, user } = await openChat();
    await user.click(composer());
    await user.keyboard('第一行{Shift>}{Enter}{/Shift}第二行');
    expect(composer().value, 'Shift+Enter 应在输入框里换行').toBe('第一行\n第二行');
    expect(createRequests(fake), 'Shift+Enter 不应发送').toHaveLength(0);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(createRequests(fake), '按 Enter 应发送').toHaveLength(1));
    expect(bodyOf(createRequests(fake)[0]).input, '发出的内容应包含换行').toBe('第一行\n第二行');
  });

  requirement('输入法选词时按 Enter 不发送', async () => {
    const { fake, user } = await openChat();
    await user.click(composer());
    await user.paste('ni');
    const input = composer();
    // 拼音输入法：按 Enter 是确认候选词。浏览器在这个 keydown 上标 isComposing，keyCode 是 229
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true });
    fireEvent.compositionEnd(input, { data: '你' });
    await quiet();
    expect(createRequests(fake), '输入法选词时的 Enter 是在确认候选词，不应发送').toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
    await waitFor(() =>
      expect(createRequests(fake), '选词结束后再按 Enter 应发送').toHaveLength(1),
    );
  });

  requirement('在输入框里按 Esc 停止生成', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '写长一点');
    run.delta('正在写');
    await expectText('正在写', '收到文字后');
    await chat.user.click(composer());
    await chat.user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        chat.fake.requests.some((request) => request.path === `/v1/runs/${run.id}/cancel`),
        '生成中按 Esc 应停止任务（调用取消接口）',
      ).toBe(true),
    );
  });

  requirement('回复完成时朗读一次，生成过程中不逐字朗读', async () => {
    const chat = await openChat();
    const run = await sendAndStart(chat, '打个招呼');
    const record = recordAnnouncements();
    run.delta('你好，');
    run.delta('我是');
    await expectText('你好，我是', '收到两段文字后');
    run.delta('助手。');
    run.endMessage();
    run.complete();
    await expectText('你好，我是助手。', '回复完成后');
    await waitFor(() =>
      expect(
        record.snapshots.at(-1) ?? '',
        '回复完成后，应在朗读区域（aria-live="polite" 等）里放上完整的回复',
      ).toContain('你好，我是助手。'),
    );
    await act(() => Promise.resolve());
    record.stop();
    const partial = record.snapshots.filter(
      (text) => text.includes('你好，') && !text.includes('你好，我是助手。'),
    );
    expect(
      partial,
      '生成过程中的半截文字出现在了朗读区域里：读屏软件会一片一片地念。对话记录本身不能是 aria-live 或 role="log"',
    ).toEqual([]);
    const appeared = record.snapshots.filter(
      (text, index) =>
        text.includes('你好，我是助手。') &&
        !(record.snapshots[index - 1] ?? '').includes('你好，我是助手。'),
    );
    expect(appeared, '完整的回复只应放进朗读区域一次，不要清掉再放、反复朗读').toHaveLength(1);
  });
});
