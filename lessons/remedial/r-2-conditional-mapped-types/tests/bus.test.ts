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
import type * as Module from '../solution/src/bus.ts';
import type { AgentEvent } from '../solution/src/events.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const learnerFile = join(target, 'src', 'bus.ts');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { createBus } = (await import(learnerFile)) as typeof Module;

const base = { run_id: 'run_demo', at: '2026-01-01T00:00:00Z' };
const started: AgentEvent = { ...base, seq: 1, type: 'run.started', data: {} };
const delta = (seq: number, text: string): AgentEvent => ({
  ...base,
  seq,
  type: 'message.delta',
  data: { message_id: 'msg_1', delta: text },
});
const requested: AgentEvent = {
  ...base,
  seq: 3,
  type: 'tool.requested',
  data: { call_id: 'call_1', name: 'calculator', arguments: { expression: '6*7' } },
};
const completed: AgentEvent = {
  ...base,
  seq: 4,
  type: 'tool.completed',
  data: { call_id: 'call_1', result: { value: 42 } },
};
/** 不在 AgentEvent 里的事件名，只用来检查通配不会多匹配 */
const toolsListed = { ...base, seq: 5, type: 'tools.listed', data: {} } as unknown as AgentEvent;

const label = (event: AgentEvent) => `#${event.seq} ${event.type}`;

// ---------- 类型断言：一次建好，各条用例读同一份结果 ----------

type TypeCheck = TypeAssertion & {
  /** 没通过时给学习者的说明：发生了什么、下一步改哪里 */
  hint: string;
};

/** 「应当报错」的断言：错误要出现在包含 text 的那一行 */
function failsAt(code: string, text: string): { expect: 'error'; code: string; line: number } {
  return { expect: 'error', code, line: lineOf(code, text) };
}

/** 断言代码的开头：建一个以 AgentEvent 为事件的总线 */
const SETUP = `import { createBus } from 'learner';
import type { AgentEvent } from './events.ts';
const bus = createBus<AgentEvent>();
`;
const BASE = `seq: 1, run_id: 'run_1', at: '2026-01-01T00:00:00Z'`;

const TYPE_CHECKS = {
  exact: [
    {
      requirement: '按事件名订阅',
      expect: 'compiles',
      code: `${SETUP}
bus.on('tool.requested', (event) => {
  const type: 'tool.requested' = event.type;
  const name: string = event.data.name;
});`,
      hint: "bus.on('tool.requested', (event) => …) 里，event 应当就是 tool.requested 事件，能直接读到 event.data.name。让 on 的第一个参数成为泛型参数，回调参数的类型用它从事件联合里挑出对应的成员",
    },
  ],
  wildcard: [
    {
      requirement: '按通配订阅',
      expect: 'compiles',
      code: `${SETUP}
bus.on('tool.*', (event) => {
  const type: 'tool.requested' | 'tool.completed' = event.type;
  if (event.type === 'tool.completed') {
    const result: Record<string, unknown> = event.data.result;
  }
});
bus.on('run.*', (event) => {
  const type: 'run.started' | 'run.completed' | 'run.failed' | 'run.cancelled' = event.type;
});`,
      hint: "bus.on('tool.*', (event) => …) 里，event 应当是 tool.requested 与 tool.completed 的联合，判断 event.type 后能读到各自的字段。通配写法要用模板字面量类型取出前缀，再挑出同一前缀的事件",
    },
  ],
  names: [
    {
      requirement: '拼错的事件名',
      ...failsAt(`${SETUP}bus.on('tool.request', () => {});`, "bus.on('tool.request'"),
      hint: "bus.on('tool.request', …) 拼错了事件名，应当报类型错误，实际却通过了。on 的第一个参数不能是 string，要限定为事件名和「前缀.*」",
    },
    {
      requirement: '不存在的通配',
      ...failsAt(`${SETUP}bus.once('tools.*', () => {});`, "bus.once('tools.*'"),
      hint: "bus.once('tools.*', …) 的前缀不存在，应当报类型错误，实际却通过了。通配写法只能由已有事件名的前缀生成，once 也要和 on 一样限定",
    },
    {
      requirement: '正确的写法',
      expect: 'compiles',
      code: `${SETUP}bus.on('message.delta', () => {});
bus.on('tool.*', () => {});
bus.once('run.*', () => {});
bus.once('run.failed', () => {});`,
      hint: "bus.on('message.delta')、bus.on('tool.*')、bus.once('run.*')、bus.once('run.failed') 都是正确的写法，应当能通过类型检查",
    },
  ],
  emit: [
    {
      requirement: '字段对不上的事件',
      ...failsAt(
        `${SETUP}bus.emit({ ${BASE}, type: 'tool.requested', data: { message_id: 'msg_1', delta: '你' } });`,
        'bus.emit(',
      ),
      hint: 'emit 了一个 type 是 tool.requested、data 却是 message.delta 字段的事件，应当报类型错误，实际却通过了。emit 的参数类型应当是总线的事件联合',
    },
    {
      requirement: '正确的事件',
      expect: 'compiles',
      code: `${SETUP}bus.emit({ ${BASE}, type: 'message.delta', data: { message_id: 'msg_1', delta: '你' } });`,
      hint: 'emit 一个完整、正确的 message.delta 事件，应当能通过类型检查',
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

test('on 只收到指定类型的事件，多个回调按订阅顺序调用', () => {
  const bus = createBus<AgentEvent>();
  const calls: string[] = [];
  bus.on('message.delta', (event) => calls.push(`第一个回调 ${label(event)}`));
  bus.on('message.delta', (event) => calls.push(`第二个回调 ${label(event)}`));
  bus.emit(started);
  bus.emit(delta(2, '你'));
  bus.emit(requested);
  bus.emit(delta(5, '好'));
  expect(
    calls,
    "依次 emit run.started、message.delta、tool.requested、message.delta 后，两个订阅 'message.delta' 的回调收到的事件",
  ).toEqual([
    '第一个回调 #2 message.delta',
    '第二个回调 #2 message.delta',
    '第一个回调 #5 message.delta',
    '第二个回调 #5 message.delta',
  ]);
});

test("on('tool.*') 收到 tool. 开头的全部事件，不收其他事件", () => {
  const bus = createBus<AgentEvent>();
  const calls: string[] = [];
  bus.on('tool.*', (event) => calls.push(label(event)));
  for (const event of [started, requested, delta(5, '好'), completed, toolsListed]) bus.emit(event);
  expect(
    calls,
    "依次 emit run.started、tool.requested、message.delta、tool.completed、tools.listed 后，订阅 'tool.*' 的回调收到的事件",
  ).toEqual(['#3 tool.requested', '#4 tool.completed']);
});

test('once 的回调只调用一次，不影响排在它后面的回调', () => {
  const bus = createBus<AgentEvent>();
  const calls: string[] = [];
  bus.once('message.delta', (event) => calls.push(`once ${label(event)}`));
  bus.on('message.delta', (event) => calls.push(`on ${label(event)}`));
  bus.once('tool.*', (event) => calls.push(`once 通配 ${label(event)}`));
  for (const event of [delta(2, '你'), requested, delta(5, '好'), completed]) bus.emit(event);
  expect(
    calls,
    '先 once 再 on 订阅 message.delta，再 once 订阅 tool.*，emit 两个 delta 和两个 tool 事件后的调用记录',
  ).toEqual([
    'once #2 message.delta',
    'on #2 message.delta',
    'once 通配 #3 tool.requested',
    'on #5 message.delta',
  ]);
});

test('调用 on、once 返回的函数后，不再收到事件', () => {
  const bus = createBus<AgentEvent>();
  const calls: string[] = [];
  const offOn = bus.on('message.delta', (event) => calls.push(`on ${label(event)}`));
  const offOnce = bus.once('message.delta', (event) => calls.push(`once ${label(event)}`));
  bus.on('message.delta', (event) => calls.push(`保留 ${label(event)}`));
  offOn();
  offOnce();
  offOn();
  bus.emit(delta(2, '你'));
  expect(
    calls,
    '取消了前两个订阅（第一个取消了两次）后 emit 一个 delta，应当只有第三个回调收到',
  ).toEqual(['保留 #2 message.delta']);
});

test("on('tool.requested') 的回调参数就是 tool.requested 事件", () => judgeTypes('exact'));

test("on('tool.*') 的回调参数是全部 tool. 事件的联合", () => judgeTypes('wildcard'));

test('拼错的事件名、不存在的通配前缀报类型错误', () => judgeTypes('names'));

test('emit 只接受字段与 type 对得上的事件', () => judgeTypes('emit'));
