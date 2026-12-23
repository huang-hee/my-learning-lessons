import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import { manualClock } from '../solution/src/clock.ts';
import type { Fields, Reply, ReviewAgent } from '../solution/src/contracts.ts';
import { waitingRun } from '../solution/src/demo.ts';
import type { AgentEvent } from '../solution/src/events.ts';
import { createServer, type EventInput } from '../solution/src/server.ts';
import { descriptionOf, dropDisabledFocus, focused, installDialog, reachable } from './browser.ts';
import { check, requirement as judge, show, unmet } from './support.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;

const REVIEW = 'src/review.ts';
const DECISION = 'src/decision.ts';
const FORM = 'src/ReviewForm.tsx';
const DIALOG = 'src/ConfirmDialog.tsx';
const PANEL = 'src/ReviewPanel.tsx';
const DRAFTS = 'src/drafts.ts';

const requirement = (name: string, run: () => Promise<void>) => judge(name, target, run);

beforeAll(installDialog);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(cleanup);

const START = Date.UTC(2026, 0, 5, 9);
const NOTE = { title: '差旅住宿标准', content: '住宿每晚最高报销 500 元。' };
const NEXT = { title: '报销复核', content: '复核后补充说明。' };
const EDITED = '住宿每晚最高报销 650 元。';
const save = (args: Fields, expiresInMs?: number) => ({
  callId: 'call_check',
  name: 'save_note',
  arguments: args,
  ...(expiresInMs && { expiresInMs }),
});
const remove = {
  callId: 'call_remove',
  name: 'delete_note',
  arguments: { note_id: 'note_old', title: '旧版标准' },
};

const decided = (
  decision: 'approve' | 'reject',
  args: Fields = NOTE,
  reason?: 'expired',
): EventInput => ({
  type: 'tool.approval_resolved',
  data: { call_id: 'call_check', decision, arguments: args, ...(reason && { reason }) },
});
const rejectedByTool: EventInput = {
  type: 'tool.failed',
  data: { call_id: 'call_check', error: { code: 'tool_rejected', message: '审核人没有同意' } },
};
const saved: EventInput = {
  type: 'tool.completed',
  data: { call_id: 'call_check', result: { note_id: 'note_check' } },
};
const cancelled: EventInput = { type: 'run.cancelled', data: {} };
const failed: EventInput = {
  type: 'run.failed',
  data: { error: { code: 'model_error', message: '模型服务出错' } },
};

/** 在等待确认的任务后面接上别的事件 */
function follow(events: readonly AgentEvent[], ...inputs: EventInput[]): AgentEvent[] {
  const { run_id } = events[0]!;
  const later = inputs.map((input, index) => ({
    ...input,
    run_id,
    seq: events.length + index + 1,
    at: new Date(START + (index + 1) * 1000).toISOString(),
  }));
  return [...events, ...later];
}

const noteRun = (runId = 'run_check', args: Fields = NOTE, expiresInMs?: number) =>
  waitingRun(runId, save(args, expiresInMs), START);

async function settle() {
  await act(() => new Promise((done) => setTimeout(done)));
  dropDisabledFocus();
}

// region open
/** 打开审核台。请求和执行都停在半路，由判题决定什么时候放行 */
async function open(events: readonly AgentEvent[]) {
  history.replaceState(null, '', location.pathname);
  const clock = manualClock(START);
  const held: { what: string; release: () => void }[] = [];
  let offline = false;
  let muted = false;
  let reply: Reply | null = null;
  const server = createServer({
    events,
    now: clock.now,
    wait: (what) => new Promise((done) => held.push({ what, release: done })),
    // 服务端的闹钟也跟着判题手里的钟走
    wakeAt: (atMs, run) => {
      const stop = clock.subscribe(() => {
        if (clock.now() < atMs) return;
        stop();
        run();
      });
      return stop;
    },
  });
  const agent: ReviewAgent = {
    ...server.agent,
    subscribe: (listener) => server.agent.subscribe(() => muted || listener()),
    approve: async (key, body) => {
      const answer = await server.agent.approve(key, body).catch((error: unknown) => {
        if (!reply) throw error;
      });
      return reply ?? answer!;
    },
    readEvents: (runId, afterSeq) =>
      offline
        ? Promise.reject(new TypeError('连接中断'))
        : server.agent.readEvents(runId, afterSeq),
  };
  const visit = (account = 'reviewer_a') =>
    render(
      <StrictMode>
        <App agent={{ ...agent, account }} clock={clock} />
      </StrictMode>,
    );
  let page = visit();
  await settle();
  return {
    server,
    clock,
    bodies: () => server.requests.map((request) => request.body),
    async release(what: 'request' | 'execute') {
      for (const item of held.splice(0)) {
        if (item.what === what) item.release();
        else held.push(item);
      }
      await settle();
    },
    async refreshPage(account?: string) {
      page.unmount();
      page = visit(account);
      await settle();
    },
    /** 拨钟，服务端和页面用的是同一个 */
    async advance(ms: number) {
      act(() => clock.set(clock.now() + ms));
      await settle();
    },
    goOffline: () => (offline = true),
    /** 有新事件时的通知送不到页面 */
    dropNotices: () => (muted = true),
    /** 请求没有被采用，服务端回答这个 */
    answer: (value: Reply) => (reply = value),
  };
}
// endregion open

const user = userEvent.setup({ delay: null });

const findButton = (name: string) => screen.queryAllByRole('button', { name })[0];
function button(name: string, where: string): HTMLElement {
  return findButton(name) ?? unmet(`这时应该有「${name}」按钮`, '页面上有', '没有找到', where);
}
async function press(name: string, where = FORM) {
  await user.click(button(name, where));
  await settle();
}
/** 用键盘按下按钮 */
async function pressKey(name: string, where = FORM) {
  button(name, where).focus();
  await user.keyboard('{Enter}');
  await settle();
}
async function select(name: string) {
  const queue = within(screen.getByRole('navigation', { name: '审核队列' }));
  await user.click(queue.getByRole('button', { name: new RegExp(name) }));
  await settle();
}
const queue = () =>
  within(screen.getByRole('navigation', { name: '审核队列' }))
    .queryAllByRole('button')
    .map((item) => item.querySelector('strong')?.textContent);

const result = () =>
  screen.queryByRole('heading', { name: /^审批结果/ })?.textContent ??
  (queue().length > 0 ? '还在等待确认' : '审核队列是空的');
const executed = () => {
  const list = screen.queryByLabelText('执行的参数');
  return list ? [...list.querySelectorAll('dd')].map((item) => item.textContent) : null;
};
const notice = () =>
  screen
    .queryAllByRole('alert')
    .map((item) => item.textContent)
    .join('');
const field = (name: string, where = FORM) =>
  screen.queryByLabelText<HTMLInputElement>(name) ??
  unmet(`这时应该能看到「${name}」输入框`, '页面上有', '没有找到', where);
const decisionButtons = () =>
  ['同意并保存', '拒绝保存', '同意删除', '拒绝删除'].filter((name) => findButton(name));

function checkFocus(name: string, what: string, where: string) {
  const expected = `焦点在「${name}」上`;
  if (focused() !== expected) unmet(what, expected, focused(), where);
}

async function edit(name: string, value: string) {
  await press('接管编辑');
  fireEvent.change(field(name), { target: { value } });
  await press('交还审批');
}

requirement('审批结果以决定事件为准，重复、乱序时不变，缺了事件显示状态未知', async () => {
  await open(follow(noteRun(), decided('reject'), rejectedByTool));
  check(result(), '审批结果：已拒绝', '审核人拒绝之后打开页面', REVIEW);
  check(executed(), null, '拒绝之后，页面上「执行的参数」', REVIEW);
  cleanup();
  await open(follow(noteRun(), decided('approve', { ...NOTE, content: EDITED }), saved));
  check(result(), '审批结果：已同意', '审核人同意之后打开页面', REVIEW);
  check(executed(), [NOTE.title, EDITED], '同意时把 500 改成了 650，页面上「执行的参数」', REVIEW);
  cleanup();

  const events = follow(noteRun(), decided('reject'), rejectedByTool);
  const earlier = { ...events[3]!, at: new Date(START - 60_000).toISOString() };
  const mixed = [events[4]!, earlier, ...events.slice(0, 3), events[2]!, events[1]!];
  await open(mixed);
  check(
    result(),
    '审批结果：已拒绝',
    '事件乱序到达，确认请求来了两遍，决定事件的时间比请求还早',
    REVIEW,
  );
  cleanup();
  await open(events.filter((event) => event.seq !== 4));
  check(
    result(),
    '审批结果：状态未知',
    '第 4 条事件没收到，后面的第 5 条已经到了，读取这次确认的结果',
    REVIEW,
  );
  check(decisionButtons(), [], '事件不全的时候，页面上能提交决定的按钮', REVIEW);
});

requirement('任务取消或失败后，待确认项变成已失效', async () => {
  for (const [end, name] of [
    [cancelled, '取消'],
    [failed, '失败'],
  ] as const) {
    await open(follow(noteRun(), end));
    check(result(), '审批结果：已失效', `等待确认时任务${name}了`, REVIEW);
    check(decisionButtons(), [], `任务${name}之后，页面上能提交决定的按钮`, REVIEW);
    cleanup();
  }
  await open(follow(noteRun(), cancelled, decided('approve')));
  check(result(), '审批结果：已失效', '任务取消之后，又到了一条「同意」的决定事件', REVIEW);
});

requirement('待确认的排在前面，先到期的先处理', async () => {
  const titled = (title: string) => ({ ...NOTE, title });
  await open([
    ...follow(noteRun('run_done', titled('已处理')), decided('reject'), rejectedByTool),
    ...noteRun('run_free', titled('没有期限')),
    ...noteRun('run_late', titled('十分钟后到期'), 600_000),
    ...noteRun('run_soon', titled('一分钟后到期'), 60_000),
    ...noteRun('run_free_2', titled('也没有期限')),
  ]);
  check(
    queue(),
    ['一分钟后到期', '十分钟后到期', '没有期限', '也没有期限', '已处理'].map(
      (title) => `保存笔记：${title}`,
    ),
    '五项确认：一项已处理，两项有期限，两项没有期限，读取队列的顺序',
    REVIEW,
  );
});

requirement('参数全部显示并原样提交，不认识的工具不套用别的说明', async () => {
  const page = await open([...noteRun(), ...noteRun('run_next', NEXT), ...noteRun('run_plain')]);
  await edit('笔记正文', EDITED);
  await press('同意并保存');
  check(
    page.bodies(),
    [{ decision: 'approve', arguments: { ...NOTE, content: EDITED } }],
    '把正文的 500 改成 650，点「同意并保存」，读取发出的请求',
    DECISION,
  );
  await page.release('request');
  check(executed(), [NOTE.title, EDITED], '决定生效之后，页面上「执行的参数」', DECISION);
  await select('报销复核');
  await press('拒绝保存');
  check(
    page.bodies()[1],
    { decision: 'reject' },
    '点「拒绝保存」，读取发出的请求',
    `${FORM} 或 ${DECISION}`,
  );
  await page.release('request');
  check(result(), '审批结果：已拒绝', '拒绝生效之后', REVIEW);
  cleanup();

  const editing = await open(noteRun());
  await press('接管编辑');
  await press('同意并保存');
  check(editing.bodies().length, 0, '还在编辑、没有交还审批时点「同意并保存」，读取请求数', FORM);
  cleanup();
  localStorage.clear();

  const wide = { ...NOTE, visibility: 'public' };
  const extra = await open(noteRun('run_check', wide));
  const text = () => screen.getByRole('main').textContent;
  check(
    text().includes('visibility') && text().includes('public'),
    true,
    '请求里多了一个字段 visibility，值是 public，表单里看得到它吗',
    FORM,
  );
  await press('同意并保存');
  check(
    extra.bodies(),
    [{ decision: 'approve', arguments: wide }],
    '请求里多了一个字段 visibility，点「同意并保存」，读取发出的请求',
    DECISION,
  );
  cleanup();

  const mail = { to: ['all@example.com'], body: '详见附件' };
  const call = { callId: 'call_mail', name: 'send_email', arguments: mail };
  await open(waitingRun('run_check', call, START));
  check(
    text().includes('all@example.com') && text().includes('详见附件'),
    true,
    '页面不认识的工具 send_email，表单里看得到它的参数吗',
    FORM,
  );
  check(decisionButtons(), [], '页面不认识的工具，出现了保存笔记或删除笔记的按钮', FORM);
});

requirement('同一项连点两次只提交一次，别的项照常提交', async () => {
  const page = await open([...noteRun(), ...noteRun('run_next', NEXT)]);
  const approve = button('同意并保存', FORM);
  act(() => {
    fireEvent.click(approve);
    fireEvent.click(approve);
  });
  await settle();
  check(page.bodies().length, 1, '在一次渲染之内连点两次「同意并保存」，读取请求数', DECISION);
  await select('报销复核');
  await press('同意并保存');
  check(
    page.server.requests.map((request) => request.key.run_id),
    ['run_check', 'run_next'],
    '第一项还在提交，另一个任务里调用编号相同的一项也点了同意，读取发出的请求',
    DECISION,
  );
  await page.release('request');
  cleanup();

  const retry = await open(noteRun());
  retry.server.loseNext('request');
  await press('同意并保存');
  await retry.release('request');
  await press('同意并保存');
  check(retry.bodies().length, 2, '第一次提交失败，再点一次「同意并保存」，读取请求数', DECISION);
});

requirement('同意之前拦住不合格的参数，拒绝不受影响', async () => {
  const page = await open(noteRun());
  for (const [value, name] of [
    ['   ', '只有空格'],
    ['字'.repeat(101), '有 101 个字'],
  ] as const) {
    await edit('笔记标题', value);
    await press('同意并保存');
    check(page.bodies().length, 0, `标题${name}，点「同意并保存」，读取请求数`, DECISION);
    check(notice() !== '', true, `标题${name}，点「同意并保存」之后有提示`, DECISION);
  }
  await press('拒绝保存');
  check(page.bodies(), [{ decision: 'reject' }], '标题不合格时点「拒绝保存」', DECISION);
  cleanup();

  const edge = await open(noteRun());
  await edit('笔记标题', '🧳'.repeat(100));
  await press('同意并保存');
  check(edge.bodies().length, 1, '标题正好 100 个字符（都是 🧳），读取请求数', DECISION);
});

requirement('响应丢失后先查任务事件，再说能不能重新提交', async () => {
  const done = await open(noteRun());
  done.server.loseNext('response');
  await press('同意并保存');
  await done.release('request');
  check(result(), '审批结果：已同意', '决定生效了，但响应丢失', DECISION);
  check(done.bodies().length, 1, '决定生效了，但响应丢失，读取请求数', DECISION);
  cleanup();

  const again = await open(noteRun());
  again.server.loseNext('request');
  await press('同意并保存');
  await again.release('request');
  const known = notice();
  check(known !== '', true, '请求没送到服务端，页面有提示', DECISION);
  check(again.bodies().length, 1, '请求没送到服务端，读取请求数', DECISION);
  cleanup();

  const offline = await open(noteRun());
  offline.server.loseNext('response');
  await press('同意并保存');
  offline.goOffline();
  await offline.release('request');
  const unsure = notice();
  check(unsure !== '', true, '响应丢失，任务事件也读不到，页面有提示', DECISION);
  if (unsure === known) {
    unmet(
      '一次是查过事件、确定没有生效，一次是事件也读不到、不知道有没有生效',
      '两种情况的提示不同',
      `都是「${known}」`,
      DECISION,
    );
  }
});

requirement('提交没有被采用、或者生效的不是自己的内容时，说明原因', async () => {
  const key = { run_id: 'run_check', call_id: 'call_check' };
  const page = await open(noteRun());
  await edit('笔记正文', EDITED);
  page.server.decideElsewhere(key, { decision: 'approve' });
  await press('同意并保存');
  await page.release('request');
  check(executed(), [NOTE.title, NOTE.content], '别人先用原参数同意，我改成 650 再同意', REVIEW);
  check(notice() !== '', true, '请求返回 200，但执行的是别人的参数，页面有说明', DECISION);
  cleanup();

  const conflict = await open(noteRun());
  conflict.server.decideElsewhere(key, { decision: 'reject' });
  await press('同意并保存');
  await conflict.release('request');
  check(result(), '审批结果：已拒绝', '别人先拒绝了，我再点同意', REVIEW);
  check(notice() !== '', true, '别人先拒绝了，我再点同意，页面有说明', DECISION);
  cleanup();

  const mine = await open(noteRun());
  await edit('笔记正文', EDITED);
  await press('同意并保存');
  await mine.release('request');
  await mine.release('execute');
  check(notice(), '', '生效的就是自己提交的参数，页面上的提示', DECISION);
  cleanup();

  const notices: string[] = [];
  for (const [reply, what] of [
    [{ status: 422, code: 'invalid_tool_arguments' }, '422，参数没有通过检查'],
    [{ status: 409, code: 'approval_conflict' }, '409，已经有了不同的决定'],
  ] as const) {
    const refused = await open(noteRun());
    refused.server.loseNext('request');
    refused.answer(reply);
    // 请求没有写进任何事件，页面能告诉审核人的只有这个回答
    await press('同意并保存');
    refused.goOffline();
    await refused.release('request');
    notices.push(notice());
    check(notice() !== '', true, `服务端返回 ${what}，页面有提示`, DECISION);
    cleanup();
  }
  if (notices[0] === notices[1]) {
    unmet(
      '422 改了参数还能再交，409 改什么都没用',
      '两种情况的提示不同',
      `都是「${notices[0]}」`,
      DECISION,
    );
  }

  const late = await open(noteRun('run_check', NOTE, 60_000));
  await press('同意并保存');
  await late.advance(61_000);
  await late.release('request');
  check(result(), '审批结果：已超时', '到期之后决定才送到服务端', REVIEW);
  const arrivedLate = notice();
  cleanup();
  const lost = await open(noteRun('run_check', NOTE, 60_000));
  lost.server.loseNext('request');
  await press('同意并保存');
  await lost.release('request');
  await lost.advance(61_000);
  check(result(), '审批结果：已超时', '决定没送到服务端，过后到期了', REVIEW);
  if (arrivedLate === '' || notice() === '' || notice() === arrivedLate) {
    unmet(
      '一次是决定送到时已经到期，一次是决定根本没送到、过后到期了',
      '都有说明，并且说的原因不同',
      `${show(arrivedLate)}，${show(notice())}`,
      DECISION,
    );
  }
});

requirement('提交中焦点留在按钮上，决定生效后移到审批结果，不抢别处的焦点', async () => {
  const page = await open(noteRun());
  await pressKey('同意并保存');
  checkFocus('同意并保存', '用键盘按下「同意并保存」，提交还没返回时的焦点', FORM);
  for (const name of ['同意并保存', '拒绝保存', '接管编辑']) {
    const item = button(name, FORM);
    check(
      item.getAttribute('aria-disabled') === 'true' || item.matches(':disabled'),
      true,
      `提交还没返回时，读屏能知道「${name}」不可用`,
      FORM,
    );
  }
  await press('拒绝保存');
  await press('接管编辑');
  check(page.bodies().length, 1, '提交还没返回时又点了「拒绝保存」，读取请求数', FORM);
  check(field('笔记正文').readOnly, true, '提交还没返回时点「接管编辑」，输入框仍是只读', FORM);
  cleanup();

  const landed = await open(noteRun());
  await pressKey('同意并保存');
  await landed.release('request');
  checkFocus('审批结果：已同意', '用键盘同意，决定生效之后的焦点', PANEL);
  cleanup();

  const removal = await open(waitingRun('run_check', remove, START));
  await pressKey('同意删除');
  await pressKey('确认删除', DIALOG);
  await removal.release('request');
  checkFocus('审批结果：已同意', '在对话框里确认删除，生效之后的焦点', PANEL);
  cleanup();

  const elsewhere = await open(noteRun());
  await press('同意并保存');
  const item = within(screen.getByRole('navigation')).getAllByRole('button')[0]!;
  item.focus();
  await elsewhere.release('request');
  check(
    document.activeElement === item,
    true,
    '提交之后焦点移到了左边的队列，决定生效时焦点还在队列上',
    PANEL,
  );
});

requirement('删除要再确认一次，焦点先在「返回」上，关掉后回到原来的按钮', async () => {
  const page = await open(waitingRun('run_check', remove, START));
  const dialog = () => screen.queryByRole('alertdialog') ?? screen.queryByRole('dialog');
  for (const [how, close] of [
    ['按 Esc', () => user.keyboard('{Escape}')],
    ['点「返回」', () => press('返回', DIALOG)],
  ] as const) {
    await pressKey('同意删除');
    if (!dialog()) unmet('按下「同意删除」', '弹出确认对话框', '没有对话框', FORM);
    checkFocus('返回', '确认对话框打开时的焦点', DIALOG);
    for (const outside of ['拒绝删除', '删除笔记：旧版标准']) {
      const item = screen
        .queryAllByRole('button', { name: new RegExp(outside), hidden: true })
        .find((element) => !dialog()?.contains(element));
      check(
        item !== undefined && reachable(item),
        false,
        `对话框开着时，外面的「${outside}」还能操作`,
        DIALOG,
      );
    }
    check(
      descriptionOf(dialog()!).includes('不能恢复'),
      true,
      '读屏打开对话框时，能从 aria-describedby 念到「删除之后不能恢复」',
      DIALOG,
    );
    await close();
    await settle();
    check(dialog() !== null, false, `${how}之后，对话框还开着`, DIALOG);
    checkFocus('同意删除', `${how}关掉对话框之后的焦点`, DIALOG);
  }
  check(page.bodies().length, 0, '打开对话框又关掉，读取请求数', FORM);
  await pressKey('同意删除');
  await pressKey('确认删除', DIALOG);
  check(
    page.bodies(),
    [{ decision: 'approve', arguments: remove.arguments }],
    '在对话框里按下「确认删除」，读取发出的请求',
    DIALOG,
  );
});

requirement('到期之后不能再提交，不用操作就显示服务端写入的结果', async () => {
  const page = await open(noteRun('run_check', NOTE, 60_000));
  // 服务端的结果还没到，这时只有页面自己的钟知道已经到期
  page.goOffline();
  act(() => page.clock.set(START + 60_000));
  await press('同意并保存');
  await press('拒绝保存');
  check(page.bodies().length, 0, '正好到期时点「同意并保存」和「拒绝保存」，读取请求数', FORM);
  cleanup();

  const dialog = await open(waitingRun('run_check', { ...remove, expiresInMs: 60_000 }, START));
  await press('同意删除');
  dialog.goOffline();
  act(() => dialog.clock.set(START + 61_000));
  await press('确认删除', DIALOG);
  check(dialog.bodies().length, 0, '对话框开着的时候到期，再点「确认删除」，读取请求数', FORM);
  cleanup();

  const idle = await open(noteRun('run_check', NOTE, 60_000));
  await idle.advance(59_000);
  check(result(), '还在等待确认', '期限 60 秒，过了 59 秒', REVIEW);
  await idle.advance(1000);
  check(result(), '审批结果：已超时', '什么都没点，过了 60 秒', REVIEW);
  cleanup();

  const silent = await open(noteRun('run_check', NOTE, 60_000));
  silent.dropNotices();
  await silent.advance(60_000);
  await silent.advance(5000);
  check(
    result(),
    '审批结果：已超时',
    '到期的通知没送到页面，什么都没点，又过了 5 秒',
    `src/useEvents.ts 或 ${REVIEW}`,
  );
  cleanup();

  const run = noteRun('run_check', NOTE, 60_000);
  await open(follow(run, decided('reject', NOTE, 'expired'), rejectedByTool));
  check(result(), '审批结果：已超时', '决定事件写明了是到期（reason 为 expired）', REVIEW);
  cleanup();
  await open(follow(run, decided('reject'), rejectedByTool));
  check(result(), '审批结果：已拒绝', '有期限的确认，在到期之前被人拒绝了', REVIEW);
  cleanup();
  await open(follow(run, decided('reject'), decided('reject', NOTE, 'expired'), rejectedByTool));
  check(result(), '审批结果：已拒绝', '被人拒绝之后，又到了一条到期的决定事件', REVIEW);
});

requirement('刷新后恢复待确认项和改到一半的参数，生效后清除草稿', async () => {
  const page = await open([...noteRun(), ...noteRun('run_next', NEXT)]);
  await press('接管编辑');
  fireEvent.change(field('笔记正文'), { target: { value: EDITED } });
  await page.refreshPage();
  check(
    queue(),
    ['保存笔记：差旅住宿标准', '保存笔记：报销复核'],
    '改到一半刷新页面，读取审核队列',
    'src/useEvents.ts',
  );
  check(field('笔记正文').value, EDITED, '改到一半刷新页面，「笔记正文」里的内容', DRAFTS);
  check(field('笔记正文').readOnly, false, '刷新之前正在编辑，刷新之后输入框是只读', DRAFTS);
  await select('报销复核');
  check(field('笔记正文').value, NEXT.content, '另一个任务里调用编号相同的一项', DRAFTS);

  await page.refreshPage('reviewer_b');
  await select('差旅住宿标准');
  check(
    [field('笔记正文').value, field('笔记正文').readOnly],
    [NOTE.content, true],
    '甲改到一半，乙在同一个浏览器登录，乙看到的正文，和是不是只读',
    DRAFTS,
  );
  await page.refreshPage();
  await select('差旅住宿标准');
  check(field('笔记正文').value, EDITED, '换回甲的账号，改到一半的正文', DRAFTS);
  await press('交还审批');
  await press('同意并保存');
  await page.release('request');
  const left = [localStorage, sessionStorage].some((store) =>
    Object.values(store).some((text) => String(text).includes('650')),
  );
  check(left, false, '决定生效之后，浏览器里还留着草稿', DRAFTS);
  cleanup();

  const broken = await open(noteRun());
  await edit('笔记正文', EDITED);
  for (const store of [localStorage, sessionStorage]) {
    for (const name of Object.keys(store)) store.setItem(name, '{');
  }
  await broken.refreshPage();
  check(field('笔记正文').value, NOTE.content, '存下的草稿损坏了，刷新之后的「笔记正文」', DRAFTS);
});
