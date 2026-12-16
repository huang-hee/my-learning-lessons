import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Component, type ReactNode } from 'react';
import { startFakeAgent, type FakeAgent, type FakeRun } from '@mll/lesson-kit/fake-agent';
import { afterEach, expect, test } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;

// waitFor 超时时只保留断言本身的说明，不附带整页 DOM
configure({ getElementError: (message) => new Error(message ?? '') });

let agent: FakeAgent | undefined;
/** 页面在渲染或处理点击时抛出的异常：React 和 jsdom 不会让它直接让测试失败，先记下来 */
let pageError: unknown = null;
const recordError = (event: ErrorEvent) => {
  pageError ??= event.error;
};
window.addEventListener('error', recordError);
afterEach(async () => {
  cleanup();
  await agent?.close();
  agent = undefined;
  pageError = null;
});

/** 学习者代码抛出异常时，换成「说明 / 期望 / 实际」三段，指出出错的文件和行 */
function thrown(what: string, expected: string, error: unknown): Error {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // 堆栈里第一处学习者的代码，只留 src/ 之后的路径和行号
  const where =
    error instanceof Error ? /(src\/[^\s():]+):(\d+):\d+/.exec(error.stack ?? '') : null;
  return new Error(
    `${what}\n期望：${expected}\n实际：抛出了 ${detail}${where === null ? '' : `（${where[1]} 第 ${where[2]} 行）`}`,
    { cause: error },
  );
}

function failIfPageThrew() {
  if (pageError !== null) {
    throw thrown('页面在渲染或处理点击时抛出了异常', '页面正常更新，不抛异常', pageError);
  }
}

/** 接住渲染时的异常，交给 failIfPageThrew 报出来 */
class Catch extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    pageError ??= error;
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const NOTE = { title: '购物清单', content: '牛奶、鸡蛋' };

/** 打开页面、点按钮发起任务，等页面连上事件流 */
async function openRun() {
  agent = await startFakeAgent();
  const fake = agent;
  const user = userEvent.setup();
  try {
    render(
      <Catch>
        <App api={{ baseUrl: fake.url, apiKey: fake.apiKey }} />
      </Catch>,
    );
  } catch (error) {
    throw thrown('打开页面时抛出了异常', '页面正常渲染', error);
  }
  failIfPageThrew();
  await user.click(screen.getByRole('button', { name: '保存笔记（需要确认）' }));
  const run = await fake.nextRun();
  await waitFor(() => expect(fake.openConnections(), '页面应该连上事件流').toBe(1));
  run.start();
  return { user, run, fake };
}

/** 找到某个工具的卡片（ToolCard 的根元素带 aria-label「工具调用 名称」） */
async function findCard(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    failIfPageThrew();
    return screen.getByRole('region', { name: `工具调用 ${name}` });
  });
}

/** 卡片上应显示状态文字 label（如「等待确认」「成功」） */
async function expectLabel(card: HTMLElement, label: string, when: string) {
  await waitFor(() => {
    failIfPageThrew();
    expect(card.textContent ?? '', `${when}，卡片上应显示「${label}」`).toContain(label);
  });
}

/** 发起一个等待确认的 save_note，返回卡片 */
async function waitingCard(args: Record<string, unknown> = NOTE) {
  const opened = await openRun();
  const callId = opened.run.requireApproval('save_note', args);
  const card = await findCard('save_note');
  await expectLabel(card, '等待确认', '收到 tool.approval_required 后');
  return { ...opened, callId, card };
}

function approvals(fake: FakeAgent) {
  return fake.requests.filter((request) => request.path.includes('/approvals/'));
}

/** 发出了几个确认请求，写成「确认请求 n 个」，失败说明里直接能读懂 */
function sent(fake: FakeAgent): string {
  return `确认请求 ${approvals(fake).length} 个`;
}

function button(card: HTMLElement, name: string): HTMLElement {
  return within(card).getByRole('button', { name });
}

function unavailable(element: HTMLElement): boolean {
  return (
    (element as HTMLButtonElement).disabled || element.getAttribute('aria-disabled') === 'true'
  );
}

/** 服务端记下决定之后，模拟工具执行完、模型说完一句话、任务完成 */
function finish(run: FakeRun, callId: string, text: string) {
  run.toolCompleted(callId, { note_id: 'note_1' });
  run.delta(text);
  run.endMessage();
  run.complete();
}

test('卡片按工具调用的进度显示：等待确认、执行中、成功、失败', async () => {
  const { run } = await openRun();
  const callId = run.requestTool('calculator', { expression: '1+2' });
  const calc = await findCard('calculator');
  await expectLabel(calc, '执行中', '自动执行的工具收到 tool.requested 后');
  run.toolCompleted(callId, { value: 3 });
  await expectLabel(calc, '成功', '收到 tool.completed 后');
  expect(calc.textContent, '成功后应显示工具的结果').toContain('3');

  const failing = run.requestTool('calculator', { expression: '1/0' });
  await waitFor(() =>
    expect(
      screen.getAllByRole('region', { name: '工具调用 calculator' }),
      '每个工具调用一张卡片',
    ).toHaveLength(2),
  );
  const cards = screen.getAllByRole('region', { name: '工具调用 calculator' });
  run.toolFailed(failing, 'tool_error', '除数不能为零');
  await expectLabel(cards[1]!, '失败', '收到 tool.failed 后');
  expect(cards[1]!.textContent, '失败时应显示工具给出的错误说明').toContain('除数不能为零');

  run.requireApproval('save_note', NOTE);
  await expectLabel(await findCard('save_note'), '等待确认', '收到 tool.approval_required 后');
});

test('参数按文本显示，不会被当成 HTML', async () => {
  const { card } = await waitingCard({
    title: '<img src=x onerror=alert(1)>',
    content: '<b>加粗</b>',
  });
  expect(card.textContent, '参数原文应该原样显示在卡片上').toContain(
    '<img src=x onerror=alert(1)>',
  );
  expect(card.querySelector('img, b'), '参数里的标签不应变成真正的元素').toBeNull();
});

test('提交期间按钮不可用，再点也只发出一个请求', async () => {
  const { user, fake, card } = await waitingCard();
  fake.respondNext('approve', { delayMs: 400 });
  await user.click(button(card, '批准'));
  await waitFor(() => expect(sent(fake), '点批准后应发出确认请求').toBe('确认请求 1 个'));
  for (const name of ['批准', '拒绝']) {
    const element = within(card).queryByRole('button', { name });
    if (element === null) continue; // 提交期间把按钮藏起来也可以
    expect(
      unavailable(element),
      `提交期间「${name}」按钮应显示为不可用（disabled 或 aria-disabled）`,
    ).toBe(true);
    await user.click(element);
  }
  await expectLabel(card, '执行中', '确认请求成功后');
  expect(sent(fake), '提交期间再点批准或拒绝，不应再发请求').toBe('确认请求 1 个');
});

test('改过参数后批准，请求带上完整的新参数', async () => {
  const { user, fake, card } = await waitingCard();
  await user.click(button(card, '修改参数'));
  const title = within(card).getByLabelText('title');
  await user.clear(title);
  await user.type(title, '周末采购');
  await user.click(button(card, '批准'));
  await waitFor(() => expect(sent(fake), '点批准后应发出确认请求').toBe('确认请求 1 个'));
  expect(approvals(fake)[0]!.body, '请求体应带上改过的参数，没改的字段也要带上').toEqual({
    decision: 'approve',
    arguments: { title: '周末采购', content: '牛奶、鸡蛋' },
  });
});

test('服务返回 422 时保留输入，并指出出错的字段', async () => {
  const { user, fake, card } = await waitingCard();
  await user.click(button(card, '修改参数'));
  const title = within(card).getByLabelText('title');
  await user.clear(title);
  await user.type(title, '   ');
  fake.respondNext('approve', {
    status: 422,
    code: 'invalid_tool_arguments',
    message: '参数不合法：title',
    details: { fields: ['title'] },
  });
  await user.click(button(card, '批准'));
  const alert = await within(card).findByRole('alert');
  expect(alert.textContent, '提示里应指出出错的字段 title').toContain('title');
  const kept = within(card).queryByLabelText('title');
  if (kept === null) {
    throw new Error(
      '422 之后参数输入框不见了\n期望：仍在修改参数的状态，输入框保留刚才输入的内容\n实际：卡片上找不到 title 输入框',
    );
  }
  expect((kept as HTMLInputElement).value, '422 后输入框应保留刚才输入的内容').toBe('   ');
  expect(kept.getAttribute('aria-invalid'), '出错的输入框应标记 aria-invalid="true"').toBe('true');
  expect(card.textContent ?? '', '422 后这个调用仍在等待确认').toContain('等待确认');

  await user.clear(kept);
  await user.type(kept, '周末采购');
  await user.click(button(card, '批准'));
  await waitFor(() => expect(sent(fake), '改好后应能再次提交').toBe('确认请求 2 个'));
  expect(approvals(fake)[1]!.body, '第二次提交应带上改好的参数').toEqual({
    decision: 'approve',
    arguments: { title: '周末采购', content: '牛奶、鸡蛋' },
  });
});

test('服务返回 409 时以服务端的结果为准，不显示成已批准', async () => {
  const { user, run, fake, callId, card } = await waitingCard();
  // 另一个标签页先拒绝了：这边的批准请求在路上时，事件流先带来了拒绝的结果
  fake.respondNext('approve', { delayMs: 300, status: 409, code: 'approval_conflict' });
  await user.click(button(card, '批准'));
  await waitFor(() => expect(sent(fake), '点批准后应发出确认请求').toBe('确认请求 1 个'));
  run.emit('tool.approval_resolved', { call_id: callId, decision: 'reject', arguments: NOTE });
  run.toolFailed(callId, 'tool_rejected', '用户拒绝了这次调用');
  const alert = await within(card).findByRole('alert');
  expect(alert.textContent, '应提示这次提交没有生效').not.toBe('');
  await expectLabel(card, '已拒绝', '409 之后');
  expect(card.textContent ?? '', '409 说明批准没有生效，不应显示「执行中」').not.toContain(
    '执行中',
  );
});

test('拒绝后任务继续，卡片显示已拒绝', async () => {
  const { user, run, fake, callId, card } = await waitingCard();
  await user.click(button(card, '拒绝'));
  await waitFor(() => expect(sent(fake), '点拒绝后应发出确认请求').toBe('确认请求 1 个'));
  expect(approvals(fake)[0]!.body, '拒绝的请求体只有 decision，不带参数').toEqual({
    decision: 'reject',
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const cancelled = () => fake.requests.some((request) => request.path.endsWith('/cancel'));
  expect(cancelled(), '拒绝一个工具调用不是停止任务，不应调用取消接口').toBe(false);
  try {
    run.toolFailed(callId, 'tool_rejected', '用户拒绝了这次调用');
    run.delta('好的，不保存了。');
    run.endMessage();
    run.complete();
  } catch (error) {
    if (run.status !== 'cancelled') throw error;
    throw new Error(
      '拒绝之后任务被取消了：拒绝只是这一个工具不执行\n期望：任务继续，模型接着回复\n实际：任务状态是 cancelled',
      { cause: error },
    );
  }
  await expectLabel(card, '已拒绝', '拒绝之后');
  await screen.findByText('好的，不保存了。');
  expect(cancelled(), '拒绝一个工具调用不是停止任务，不应调用取消接口').toBe(false);
});

test('只用键盘就能批准，提交后焦点留在卡片里', async () => {
  const { user, run, fake, callId, card } = await waitingCard();
  button(card, '批准').focus();
  await user.keyboard('{Enter}');
  await waitFor(() =>
    expect(sent(fake), '在批准按钮上按 Enter 应发出确认请求').toBe('确认请求 1 个'),
  );
  finish(run, callId, '已保存');
  await expectLabel(card, '成功', '工具执行完后');
  const active = document.activeElement;
  expect(
    active !== null && active !== document.body && card.contains(active),
    `确认按钮消失后，焦点应留在这张卡片上，实际在 ${active === document.body ? 'body' : (active?.tagName ?? '无')}`,
  ).toBe(true);
});
