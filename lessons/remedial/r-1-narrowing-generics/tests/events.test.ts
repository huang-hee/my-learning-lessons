import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertNoLearnerErrors,
  checkTypes,
  formatFailure,
  lineOf,
  type TypeAssertion,
} from '@mll/lesson-kit/types';
import { expect, test } from 'vitest';
import type * as Module from '../solution/src/events.ts';
import { errorsAfterAddingMember } from './add-member.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const learnerFile = join(target, 'src', 'events.ts');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { isTerminal, summarize, pickEvents } = (await import(learnerFile)) as typeof Module;

// 运行时用的事件：每种一个，字段取值符合规格
const base = { run_id: 'run_demo', at: '2026-01-01T00:00:00Z' };
const EVENTS: Module.AgentEvent[] = [
  { ...base, seq: 1, type: 'run.started', data: {} },
  { ...base, seq: 2, type: 'message.delta', data: { message_id: 'msg_1', delta: '你好' } },
  {
    ...base,
    seq: 3,
    type: 'tool.requested',
    data: { call_id: 'call_1', name: 'calculator', arguments: { expression: '1+1' } },
  },
  {
    ...base,
    seq: 4,
    type: 'tool.completed',
    data: { call_id: 'call_1', result: { value: 2 } },
  },
  { ...base, seq: 5, type: 'run.completed', data: { output: '结果是 2' } },
  {
    ...base,
    seq: 6,
    type: 'run.failed',
    data: { error: { code: 'llm_timeout', message: '模型超时' } },
  },
  { ...base, seq: 7, type: 'run.cancelled', data: {} },
];

function eventOf(type: Module.EventType): Module.AgentEvent {
  const found = EVENTS.find((event) => event.type === type);
  if (!found) throw new Error(`测试数据里没有 ${type}`);
  return found;
}

// ---------- 类型断言：一次建好，各条用例读同一份结果 ----------

type TypeCheck = TypeAssertion & {
  /** 没通过时给学习者的说明：发生了什么、下一步改哪里 */
  hint: string;
};

/** 「应当报错」的断言：错误要出现在包含 text 的那一行 */
function failsAt(code: string, text: string): { expect: 'error'; code: string; line: number } {
  return { expect: 'error', code, line: lineOf(code, text) };
}

const ALL_CASES = [
  'run.started',
  'message.delta',
  'tool.requested',
  'tool.completed',
  'run.completed',
  'run.failed',
];

/** 一个 switch：列出给定的 case，default 交给 assertNever */
function switchWith(cases: readonly string[]): string {
  return `import { assertNever, type AgentEvent } from 'learner';
export function handle(event: AgentEvent): string {
  switch (event.type) {
${cases.map((type) => `    case '${type}':`).join('\n')}
      return event.type;
    default:
      return assertNever(event);
  }
}`;
}

const TYPE_CHECKS = {
  narrow: [
    {
      requirement: 'isTerminal 收窄',
      expect: 'compiles',
      code: `import { isTerminal, type AgentEvent } from 'learner';
declare const event: AgentEvent;
if (isTerminal(event)) {
  const terminal: 'run.completed' | 'run.failed' | 'run.cancelled' = event.type;
} else {
  const rest: 'run.started' | 'message.delta' | 'tool.requested' | 'tool.completed' = event.type;
}`,
      hint: 'if (isTerminal(event)) 里，event.type 应当只剩三种终态；else 里应当只剩另外四种。isTerminal 的返回类型要写成类型谓词（event is …），返回 boolean 不会收窄',
    },
  ],
  exhaustive: [
    {
      requirement: '漏一种时报错',
      ...failsAt(switchWith(ALL_CASES), 'return assertNever(event)'),
      hint: 'switch 漏掉 run.cancelled 时，default 里的 assertNever(event) 应当报类型错误，实际却通过了。检查 AgentEvent 是不是可辨识联合（每个成员的 type 是字面量），以及 assertNever 的参数是不是 never',
    },
    {
      requirement: '全部处理时通过',
      expect: 'compiles',
      code: switchWith([...ALL_CASES, 'run.cancelled']),
      hint: 'switch 处理了全部 7 种事件，default 里的 event 应当被收窄成 never，assertNever(event) 应当能通过。AgentEvent 要写成可辨识联合：只判断 event.type 时，event 本身不会被收窄',
    },
  ],
  pickType: [
    {
      requirement: 'pickEvents 返回类型',
      expect: 'compiles',
      code: `import { pickEvents, type AgentEvent } from 'learner';
declare const events: AgentEvent[];
const requested = pickEvents(events, 'tool.requested');
const first = requested[0];
if (first) {
  const type: 'tool.requested' = first.type;
  const name: string = first.data.name;
  const callId: string = first.data.call_id;
}`,
      hint: "pickEvents(events, 'tool.requested') 的返回值应当是 tool.requested 事件的数组，元素上能直接读到 data.name，不用再写 as。让第二个参数成为泛型参数，返回类型用它从 AgentEvent 里挑出对应的成员",
    },
  ],
  pickName: [
    {
      requirement: '错误的事件名',
      ...failsAt(
        `import { pickEvents, type AgentEvent } from 'learner';
declare const events: AgentEvent[];
pickEvents(events, 'tool.request');`,
        "pickEvents(events, 'tool.request')",
      ),
      hint: "pickEvents(events, 'tool.request') 写错了事件名，应当报类型错误，实际却通过了。第二个参数的类型要约束在 AgentEvent['type'] 里，不能是 string",
    },
    {
      requirement: '正确的事件名',
      expect: 'compiles',
      code: `import { pickEvents, type AgentEvent } from 'learner';
declare const events: AgentEvent[];
pickEvents(events, 'tool.completed');`,
      hint: "pickEvents(events, 'tool.completed') 是正确的用法，应当能通过类型检查",
    },
  ],
} satisfies Record<string, TypeCheck[]>;

const groups = Object.entries(TYPE_CHECKS);
const report = checkTypes({
  learnerFile,
  assertions: groups.flatMap(([, checks]) => checks),
});
const resultsOf = new Map(
  groups.map(([name], index) => {
    const offset = groups.slice(0, index).reduce((sum, [, checks]) => sum + checks.length, 0);
    const checks: TypeCheck[] = TYPE_CHECKS[name as keyof typeof TYPE_CHECKS];
    return [name, checks.map((check, at) => ({ check, result: report.results[offset + at]! }))];
  }),
);

/** 先确认文件本身没有类型错误，再逐条看断言；没通过时抛出「说明 / 期望 / 实际」 */
function judgeTypes(group: keyof typeof TYPE_CHECKS): void {
  assertNoLearnerErrors(report);
  for (const { check, result } of resultsOf.get(group) ?? []) {
    if (result.passed) continue;
    // 行号指的是判题内部的代码，学习者看不到，只留报错本身
    const actual = result.actual?.replace(/^第 \d+ 行：/, '');
    throw new Error(formatFailure({ ...result, message: check.hint, actual }));
  }
}

// ---------- 判题要求 ----------

test('isTerminal 只对 run.completed、run.failed、run.cancelled 返回 true', () => {
  for (const event of EVENTS) {
    const expected = ['run.completed', 'run.failed', 'run.cancelled'].includes(event.type);
    expect(isTerminal(event), `isTerminal(${event.type} 事件) 的返回值不对`).toBe(expected);
  }
});

test('isTerminal 判断为真时，事件被收窄成三种终态事件', () => judgeTypes('narrow'));

test('summarize 按事件类型返回对应的说明', () => {
  const expected: Record<Module.EventType, string> = {
    'run.started': '任务开始',
    'message.delta': '文字：你好',
    'tool.requested': '请求工具 calculator',
    'tool.completed': '工具 call_1 完成',
    'run.completed': '任务完成：结果是 2',
    'run.failed': '任务失败：llm_timeout',
    'run.cancelled': '任务已取消',
  };
  for (const [type, text] of Object.entries(expected)) {
    const event = eventOf(type as Module.EventType);
    expect(summarize(event), `summarize(${type} 事件) 的返回值不对`).toBe(text);
  }
});

test('switch 漏处理一种事件时，assertNever 那一行报类型错误', () => judgeTypes('exhaustive'));

/** 规格里有、本节没选的 tool.failed：模拟服务端以后加了这种事件 */
const NEW_MEMBER = `{ seq: number; run_id: string; at: string; type: 'tool.failed'; data: { call_id: string; error: { code: string; message: string } } }`;

test('AgentEvent 新加一种事件、summarize 没有处理时，编译报错', () => {
  assertNoLearnerErrors(report);
  const result = errorsAfterAddingMember(learnerFile, 'AgentEvent', NEW_MEMBER);
  if (result.kind === 'not-union') {
    throw new Error(
      [
        '判题要往 AgentEvent 里加一种事件，但没找到 type AgentEvent = … 的声明。把 AgentEvent 写成各种事件的联合类型（type AgentEvent = RunStarted | MessageDelta | …）',
        '期望：events.ts 里有 type AgentEvent = … | … 的类型别名',
        '实际：没有找到（可能写成了 interface）',
      ].join('\n'),
    );
  }
  if (result.errors.length === 0) {
    throw new Error(
      [
        '判题在 AgentEvent 里加了一种 tool.failed 事件，summarize 没有处理它，文件却照样通过了类型检查：新事件会悄悄走到函数末尾。在 switch 的 default 里调用 assertNever(event)，或者给 summarize 写上返回类型 string',
        '期望：加了 tool.failed 之后，summarize 那里报类型错误',
        '实际：没有任何类型错误',
      ].join('\n'),
    );
  }
});

test('pickEvents 按原来的顺序返回指定类型的事件', () => {
  const events = [...EVENTS, { ...eventOf('message.delta'), seq: 8 }];
  const picked = pickEvents(events, 'message.delta');
  expect(
    picked.map((event) => event.seq),
    'pickEvents(events, "message.delta") 应当返回 seq 为 2、8 的两个事件',
  ).toEqual([2, 8]);
  expect(pickEvents(EVENTS.slice(0, 2), 'run.failed'), '没有这种事件时应当返回空数组').toEqual([]);
});

test('pickEvents 的返回值能直接读到该类型事件的字段', () => judgeTypes('pickType'));

test('pickEvents 传入不存在的事件名时报类型错误', () => judgeTypes('pickName'));
