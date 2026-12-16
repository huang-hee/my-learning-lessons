import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type { AgentEvent } from '../solution/src/events.ts';
import type * as RunStateModule from '../solution/src/runState.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { initialRun, reduceRun, canSend, canCancel, canApprove } = (await import(
  join(target, 'src', 'runState.ts')
)) as typeof RunStateModule;

type RunState = RunStateModule.RunState;
type Payload<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>['data'];

const RUN_ID = 'run_test';
const CALC = 'call_calc';
const NOTE = 'call_note';

/** 按规格的格式造一个事件 */
function event<T extends AgentEvent['type']>(seq: number, type: T, data: Payload<T>): AgentEvent {
  return { seq, run_id: RUN_ID, type, at: '2025-01-01T08:00:00.000Z', data } as AgentEvent;
}

/** 一次完整的任务：说一句话 → 自动执行 calculator → 改参数后批准 save_note → 再说一句 → 完成 */
const fullRun: AgentEvent[] = [
  event(1, 'run.started', {}),
  event(2, 'message.delta', { message_id: 'msg_1', delta: '我先' }),
  event(3, 'message.delta', { message_id: 'msg_1', delta: '算一下。' }),
  event(4, 'message.completed', { message_id: 'msg_1', content: '我先算一下。' }),
  event(5, 'tool.requested', {
    call_id: CALC,
    name: 'calculator',
    arguments: { expression: '1+2' },
  }),
  event(6, 'tool.completed', { call_id: CALC, result: { value: 3 } }),
  event(7, 'tool.requested', {
    call_id: NOTE,
    name: 'save_note',
    arguments: { title: '结果', content: '3' },
  }),
  event(8, 'tool.approval_required', {
    call_id: NOTE,
    name: 'save_note',
    arguments: { title: '结果', content: '3' },
  }),
  event(9, 'tool.approval_resolved', {
    call_id: NOTE,
    decision: 'approve',
    arguments: { title: '计算结果', content: '3' },
  }),
  event(10, 'tool.completed', { call_id: NOTE, result: { note_id: 'note_1' } }),
  event(11, 'message.delta', { message_id: 'msg_2', delta: '已保存' }),
  event(12, 'message.completed', { message_id: 'msg_2', content: '已保存' }),
  event(13, 'run.completed', { output: '已保存' }),
];

/** 学习者代码抛出异常时，换成「说明 / 期望 / 实际」三段，指出是哪一步抛的 */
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

/** 调用 reduceRun；抛出异常时说明是应用哪个事件时抛的 */
function reduce(state: RunState, item: AgentEvent): RunState {
  try {
    return reduceRun(state, item);
  } catch (error) {
    throw thrown(
      `应用 ${item.seq} 号事件 ${item.type} 时，reduceRun 抛出了异常`,
      '返回新的 state，不抛异常',
      error,
    );
  }
}

function replay(events: readonly AgentEvent[], from: RunState = initialRun): RunState {
  return events.reduce(reduce, from);
}

/** 收到前 n 个事件后的状态 */
function after(n: number): RunState {
  return replay(fullRun.slice(0, n));
}

function texts(state: RunState): string[] {
  return state.messages.map((message) => message.text);
}

/** 检查前提：前面的事件要先能正常应用，否则后面的判断没有意义 */
function expectStatus(state: RunState, status: string, when: string) {
  expect(
    state.status,
    `${when}，状态应为 ${status}（这一条依赖「按顺序应用一次任务的全部事件」先满足）`,
  ).toBe(status);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

test('按顺序应用一次任务的全部事件，得到正确的状态、文字、工具调用和输出', () => {
  expect(after(1).status, '收到 run.started 后状态应为 running').toBe('running');
  expect(texts(after(3)), '同一条回复的两段 message.delta 应该拼在一起').toEqual(['我先算一下。']);
  expect(after(4).messages[0]?.completed, '收到 message.completed 后这条回复应标记为完成').toBe(
    true,
  );

  const calc = after(5).toolCalls.find((call) => call.callId === CALC);
  expect(calc?.status, '收到 tool.requested 后应出现这个工具调用，状态为 requested').toBe(
    'requested',
  );
  expect(calc?.arguments, '工具调用应带上参数').toEqual({ expression: '1+2' });
  expect(
    after(6).toolCalls.find((call) => call.callId === CALC),
    '收到 tool.completed 后工具状态应为 completed，并带上结果',
  ).toMatchObject({ status: 'completed', result: { value: 3 } });

  expect(after(8).status, '收到 tool.approval_required 后任务状态应为 waiting_approval').toBe(
    'waiting_approval',
  );
  expect(
    after(8).toolCalls.find((call) => call.callId === NOTE)?.status,
    '等待确认的工具调用，状态应为 waiting_approval',
  ).toBe('waiting_approval');

  const approved = after(9);
  expect(approved.status, '收到 tool.approval_resolved 后任务应回到 running').toBe('running');
  expect(
    approved.toolCalls.find((call) => call.callId === NOTE),
    '批准后工具状态应为 approved，参数换成用户改过的最终参数',
  ).toMatchObject({ status: 'approved', arguments: { title: '计算结果', content: '3' } });

  const done = after(13);
  expect(done.status, '收到 run.completed 后状态应为 completed').toBe('completed');
  expect(done.output, 'run.completed 里的 output 应该记下来').toBe('已保存');
  expect(texts(done), '两条回复按到达顺序排列').toEqual(['我先算一下。', '已保存']);
  expect(done.lastSeq, 'lastSeq 应该是最后应用的事件序号').toBe(13);

  const failed = replay([
    event(1, 'run.started', {}),
    event(2, 'tool.requested', {
      call_id: CALC,
      name: 'calculator',
      arguments: { expression: '1/0' },
    }),
    event(3, 'tool.failed', { call_id: CALC, error: { code: 'tool_error', message: '除以零' } }),
    event(4, 'run.failed', { error: { code: 'llm_error', message: '模型服务出错' } }),
  ]);
  expect(failed.toolCalls[0], '收到 tool.failed 后工具状态应为 failed，并带上错误').toMatchObject({
    status: 'failed',
    error: { code: 'tool_error' },
  });
  expect(failed.status, '收到 run.failed 后状态应为 failed').toBe('failed');
  expect(failed.error?.code, 'run.failed 里的错误应该记下来').toBe('llm_error');

  const corrected = replay([
    event(1, 'run.started', {}),
    event(2, 'message.delta', { message_id: 'msg_1', delta: '半截' }),
    event(3, 'message.completed', { message_id: 'msg_1', content: '完整的一句话' }),
  ]);
  expect(texts(corrected), 'message.completed 的 content 是完整内容，应覆盖拼出来的文字').toEqual([
    '完整的一句话',
  ]);
});

test('不修改传入的 state', () => {
  let state = deepFreeze(structuredClone(initialRun));
  const before = JSON.stringify(state);
  for (const item of fullRun) {
    try {
      state = deepFreeze(reduceRun(state, item));
    } catch (error) {
      throw thrown(
        `应用 ${item.seq} 号事件 ${item.type} 时改动了传入的 state（判题把它冻结了，push、直接赋值都会抛错）`,
        '用展开运算符、map 等返回新的对象和数组，不改传入的 state',
        error,
      );
    }
  }
  expect(JSON.stringify(initialRun), 'initialRun 不应被改动').toBe(before);
});

test('重复的序号直接忽略，文字不会重复', () => {
  const state = after(3);
  expect(texts(state), '前提：收到 1～3 后文字应为「我先算一下。」').toEqual(['我先算一下。']);
  const again = reduce(reduce(state, fullRun[1]!), fullRun[2]!);
  expect(texts(again), '2、3 号事件再收到一次，文字不应重复').toEqual(['我先算一下。']);
  expect(again.lastSeq, '重复的事件不应改变 lastSeq').toBe(3);
  expect(again.needsResync, '重复的事件不是缺口，needsResync 应仍为 false').toBe(false);

  const tool = reduce(after(5), fullRun[4]!);
  expect(tool.toolCalls, '5 号 tool.requested 再收到一次，不应出现两个工具调用').toHaveLength(1);
});

test('序号跳过时不应用这个事件，并标记 needsResync', () => {
  const state = after(2);
  expect(state.needsResync, '序号连续时 needsResync 应为 false').toBe(false);
  const skipped = reduce(state, fullRun[3]!);
  expect(skipped.needsResync, '收到 1、2 后直接来了 4，needsResync 应为 true').toBe(true);
  expect(texts(skipped), '缺口后面的事件不应被应用').toEqual(['我先']);
  expect(skipped.lastSeq, '缺口后面的事件不应推进 lastSeq').toBe(2);
});

test('当前状态下不允许的事件被忽略并记进 illegalEvents，不抛错', () => {
  const running = after(4);
  expectStatus(running, 'running', '收到 1～4 后');
  const cases: { state: RunState; event: AgentEvent; label: string }[] = [
    { state: running, event: event(5, 'run.started', {}), label: 'running 时又来 run.started' },
    {
      state: running,
      event: event(5, 'tool.approval_resolved', {
        call_id: NOTE,
        decision: 'approve',
        arguments: {},
      }),
      label: '没在等确认时来了 tool.approval_resolved',
    },
    {
      state: after(8),
      event: event(9, 'message.delta', { message_id: 'msg_x', delta: '插话' }),
      label: '等待确认时来了 message.delta',
    },
  ];
  for (const { state, event: illegal, label } of cases) {
    let next: RunState;
    try {
      next = reduceRun(state, illegal);
    } catch (error) {
      throw thrown(
        `${label}：reduceRun 抛出了异常`,
        '不抛错，忽略这个事件并记进 illegalEvents',
        error,
      );
    }
    expect(next.status, `${label}：任务状态不应改变`).toBe(state.status);
    expect(next.messages, `${label}：消息不应改变`).toEqual(state.messages);
    expect(next.toolCalls, `${label}：工具调用不应改变`).toEqual(state.toolCalls);
    expect(
      next.illegalEvents.at(-1),
      `${label}：应在 illegalEvents 末尾记下这个事件的序号、类型和当时的状态`,
    ).toEqual({ seq: illegal.seq, type: illegal.type, status: state.status });
    expect(next.lastSeq, `${label}：这个序号已经收到，lastSeq 应推进到 ${illegal.seq}`).toBe(
      illegal.seq,
    );
  }
});

test('任务进入终态后，再来的事件都不生效', () => {
  const finished = after(13);
  expectStatus(finished, 'completed', '收到全部 13 个事件后');
  const late = replay(
    [
      event(14, 'message.delta', { message_id: 'msg_2', delta: '（迟到）' }),
      event(15, 'run.failed', { error: { code: 'llm_error', message: '迟到的失败' } }),
    ],
    finished,
  );
  expect(late.status, '完成后再来 run.failed，状态应仍为 completed').toBe('completed');
  expect(texts(late), '完成后再来的文字不应显示').toEqual(['我先算一下。', '已保存']);
  expect(late.error, '完成后再来的错误不应记下').toBeNull();

  const cancelled = replay([event(1, 'run.started', {}), event(2, 'run.cancelled', {})]);
  expectStatus(cancelled, 'cancelled', '收到 run.started、run.cancelled 后');
  const resumed = replay(
    [event(3, 'message.delta', { message_id: 'msg_1', delta: '还在说' })],
    cancelled,
  );
  expect(texts(resumed), '取消后再来的文字不应显示').toEqual([]);
});

test('不认识的事件类型只推进序号，其余不变', () => {
  const state = after(4);
  expectStatus(state, 'running', '收到 1～4 后');
  // 服务端以后可能加新的事件类型，规格要求客户端忽略不认识的类型
  const unknown = {
    seq: 5,
    run_id: RUN_ID,
    type: 'run.progress',
    at: '2025-01-01T08:00:00.000Z',
    data: {},
  };
  let next: RunState;
  try {
    next = reduceRun(state, unknown as unknown as AgentEvent);
  } catch (error) {
    throw thrown(
      '收到不认识的事件类型 run.progress 时，reduceRun 抛出了异常',
      '只推进 lastSeq，其余不变',
      error,
    );
  }
  expect(next.lastSeq, '不认识的事件也占一个序号，lastSeq 应推进到 5').toBe(5);
  expect(next.status, '状态不应改变').toBe('running');
  expect(next.messages, '消息不应改变').toEqual(state.messages);
  expect(next.illegalEvents, '不认识的类型不算非法事件').toEqual(state.illegalEvents);
  expect(texts(reduce(next, { ...fullRun[4]!, seq: 6 })), '之后的事件照常应用').toEqual([
    '我先算一下。',
  ]);
});

test('只有任务结束后才能发送，没结束时才能取消', () => {
  const states: [string, RunState, boolean][] = [
    ['刚创建（queued）', initialRun, false],
    ['running', after(4), false],
    ['waiting_approval', after(8), false],
    ['completed', after(13), true],
    [
      'failed',
      replay([
        event(1, 'run.started', {}),
        event(2, 'run.failed', { error: { code: 'llm_error', message: 'x' } }),
      ]),
      true,
    ],
    ['cancelled', replay([event(1, 'run.cancelled', {})]), true],
  ];
  for (const [label, state, ended] of states) {
    expect(canSend(state), `${label} 时 canSend 应为 ${ended}`).toBe(ended);
    expect(canCancel(state), `${label} 时 canCancel 应为 ${!ended}`).toBe(!ended);
  }
});

test('等待确认期间只能批准正在等待的那个工具调用', () => {
  const waiting = after(8);
  expectStatus(waiting, 'waiting_approval', '收到 1～8 后');
  expect(canApprove(waiting, NOTE), '等待确认的 save_note 应能批准').toBe(true);
  expect(canApprove(waiting, CALC), '已经完成的 calculator 不能批准').toBe(false);
  expect(canApprove(waiting, 'call_other'), '不存在的调用不能批准').toBe(false);
  expect(canApprove(after(9), NOTE), '已经批准过的调用不能再批准').toBe(false);
  expect(canApprove(after(4), NOTE), 'running 时不能批准').toBe(false);
  const cancelled = reduce(waiting, event(9, 'run.cancelled', {}));
  expectStatus(cancelled, 'cancelled', '等待确认时收到 run.cancelled 后');
  expect(
    canApprove(cancelled, NOTE),
    '等待确认时任务被取消了，save_note 虽然还停在 waiting_approval，也不能再批准',
  ).toBe(false);
});
