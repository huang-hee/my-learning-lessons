import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertNoLearnerErrors,
  checkTypes,
  formatFailure,
  lineOf,
  type TypeAssertion,
  type TypeCheckReport,
} from '@mll/lesson-kit/types';
import { expect, test } from 'vitest';
import { previewTypes } from '../dev/preview-types.ts';
import type * as ErrorMessage from '../solution/exercises/error-message.ts';
import type * as Pluck from '../solution/exercises/pluck.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const fileOf = (name: string) => join(target, 'exercises', `${name}.ts`);

/** 练习文件被删掉或改了名时，只让对应的要求不通过，不影响其他练习 */
async function load<T>(name: string): Promise<T | undefined> {
  // 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
  return existsSync(fileOf(name)) ? ((await import(fileOf(name))) as T) : undefined;
}
function missing(name: string): Error {
  return new Error(
    [
      `找不到练习文件 exercises/${name}.ts，判题读不到它`,
      `期望：exercises/${name}.ts 存在`,
      '实际：文件不存在',
    ].join('\n'),
  );
}
/**
 * 调用学习者的函数；函数抛出异常时，换成「说明 / 期望 / 实际」三段，写明是哪个输入、对应哪节补课，
 * 不让一行英文的异常信息直接出现在判题输出里。
 */
function call<T>(shown: string, remedial: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}：${error.message}` : String(error);
    throw new Error(
      [
        `${shown} 抛出了异常，没有返回结果。检查这个输入会走到哪个分支、在哪里出错。${remedial}`,
        '期望：正常返回，不抛异常',
        `实际：抛出 ${detail}`,
      ].join('\n'),
      { cause: error },
    );
  }
}

const errorModule = await load<typeof ErrorMessage>('error-message');
const pluckModule = await load<typeof Pluck>('pluck');

/** 每条失败说明的最后一句：错了去哪节补课 */
const R1 = '这一条对应补课 R.1「类型收窄与泛型」';
const R2 = '这一条对应补课 R.2「条件类型与映射类型」';

/** 判断两个类型是否完全相同（any、never 也能分辨） */
const EQUAL = `type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;`;

type TypeCheck = TypeAssertion & {
  /** 没通过时给学习者的说明 */
  hint: string;
};

/** 「应当报错」的断言：错误要出现在包含 text 的那一行 */
function failsAt(code: string, text: string): { expect: 'error'; code: string; line: number } {
  return { expect: 'error', code, line: lineOf(code, text) };
}

/** 一个练习文件一份类型检查结果 */
function checkFile(name: string, checks: TypeCheck[]) {
  const report = existsSync(fileOf(name))
    ? checkTypes({ learnerFile: fileOf(name), assertions: checks })
    : undefined;
  return { name, checks, report };
}

/**
 * 先确认文件本身没有类型错误，再逐条看断言；没通过时抛出「说明 / 期望 / 实际」。
 * show 给出时，把编译器算出的 names 这几个变量的类型写进「实际」，比报错原文好懂。
 */
function judgeTypes(
  file: { name: string; checks: TypeCheck[]; report: TypeCheckReport | undefined },
  remedial: string,
  show?: { code: string; names: string[]; expected: string },
): void {
  if (file.report === undefined) throw missing(file.name);
  assertNoLearnerErrors(file.report);
  file.report.results.forEach((result, index) => {
    if (result.passed) return;
    const check = file.checks[index]!;
    let actual = result.actual?.replace(/^第 \d+ 行：/, '');
    let expected = result.expected;
    if (show) {
      const { types } = previewTypes(fileOf(file.name), show.code);
      actual = show.names.map((name) => `${name} 是 ${types.get(name) ?? '（取不到）'}`).join('；');
      expected = show.expected;
    }
    throw new Error(
      formatFailure({ ...result, message: `${check.hint}。${remedial}`, expected, actual }),
    );
  });
}

// ---------- 练习 2～4 的类型检查 ----------

const CALLS = `const calls = [
  { call_id: 'call_1', name: 'calculator', attempts: 2 },
  { call_id: 'call_2', name: 'save_note', attempts: 1 },
];`;

const pluckFile = checkFile('pluck', [
  {
    requirement: '返回类型跟着字段走',
    expect: 'compiles',
    code: `import { pluck } from 'learner';
${CALLS}
const names: string[] = pluck(calls, 'name');
const attempts: number[] = pluck(calls, 'attempts');`,
    hint: "pluck(calls, 'name') 的返回值应当是 string[]，pluck(calls, 'attempts') 应当是 number[]。用泛型参数表示数组元素和字段名，返回类型写成「元素类型按字段名取值」的数组",
  },
  {
    requirement: '不是 any',
    ...failsAt(
      `import { pluck } from 'learner';
${CALLS}
const wrong: boolean[] = pluck(calls, 'name');`,
      'const wrong',
    ),
    hint: "把 pluck(calls, 'name') 赋给 boolean[] 应当报类型错误，实际却通过了：返回值多半是 any[]，类型检查等于关掉了",
  },
]);

const pluckKeyFile = checkFile('pluck', [
  {
    requirement: '拼错的字段名',
    ...failsAt(
      `import { pluck } from 'learner';
${CALLS}
pluck(calls, 'nmae');`,
      "pluck(calls, 'nmae')",
    ),
    hint: "pluck(calls, 'nmae') 拼错了字段名，应当报类型错误，实际却通过了。字段名参数要约束在元素类型的键里（keyof）",
  },
  {
    requirement: '正确的字段名',
    expect: 'compiles',
    code: `import { pluck } from 'learner';
${CALLS}
pluck(calls, 'call_id');`,
    hint: "pluck(calls, 'call_id') 是正确的用法，应当能通过类型检查",
  },
]);

const ARGS_CASES = `declare function getWeather(args: { city: string }): Promise<string>;
declare function saveNote(args: { text: string; pinned?: boolean }): void;`;

const argsFile = checkFile('args-of', [
  {
    requirement: 'ArgsOf',
    expect: 'compiles',
    code: `import type { ArgsOf } from 'learner';
${EQUAL}
${ARGS_CASES}
const weather: Equal<ArgsOf<typeof getWeather>, { city: string }> = true;
const note: Equal<ArgsOf<typeof saveNote>, { text: string; pinned?: boolean }> = true;
const notFunction: Equal<ArgsOf<string>, never> = true;`,
    hint: 'ArgsOf 应当取出函数第一个参数的类型，传入的不是函数时得到 never。在条件类型里用 infer 声明要取出的那一段',
  },
]);

const EVENTS = `type Ev =
  | { type: 'message.delta'; data: { delta: string } }
  | { type: 'tool.requested'; data: { name: string } };`;

const handlerFile = checkFile('handler-map', [
  {
    requirement: '回调参数',
    expect: 'compiles',
    code: `import type { HandlerMap } from 'learner';
${EVENTS}
const handlers: HandlerMap<Ev> = {
  'message.delta': (event) => {
    const text: string = event.data.delta;
  },
  'tool.requested': (event) => {
    const name: string = event.data.name;
  },
};
const partial: HandlerMap<Ev> = { 'tool.requested': () => {} };`,
    hint: "HandlerMap<Ev> 的 'message.delta' 回调里，event 应当就是 message.delta 事件，能直接读到 event.data.delta；只写其中几个键也应当可以。遍历事件联合的每个成员，用 as 把成员的 type 当作键",
  },
  {
    requirement: '多余的键',
    ...failsAt(
      `import type { HandlerMap } from 'learner';
${EVENTS}
const typo: HandlerMap<Ev> = { 'tool.request': () => {} };`,
      'const typo',
    ),
    hint: "HandlerMap<Ev> 里写了不存在的事件名 'tool.request'，应当报类型错误，实际却通过了：键的类型太宽，比如写成了 string",
  },
]);

// ---------- 判题要求 ----------

test('练习 1：errorMessage 从 Error、字符串、带 message 字段的对象里取出说明，其他值返回「未知错误」', () => {
  const cases: [string, unknown, string][] = [
    ["new Error('模型超时')", new Error('模型超时'), '模型超时'],
    ["'连接断开'", '连接断开', '连接断开'],
    ["{ message: '服务端返回 500' }", { message: '服务端返回 500' }, '服务端返回 500'],
    ['{ message: 404 }', { message: 404 }, '未知错误'],
    ['null', null, '未知错误'],
    ['undefined', undefined, '未知错误'],
    ['42', 42, '未知错误'],
  ];
  if (errorModule === undefined) throw missing('error-message');
  for (const [shown, input, expected] of cases) {
    const actual = call(`errorMessage(${shown})`, R1, () => errorModule.errorMessage(input));
    expect(actual, `errorMessage(${shown}) 的返回值不对。${R1}`).toBe(expected);
  }
});

test('练习 2：pluck 按原来的顺序取出每一项的指定字段', () => {
  if (pluckModule === undefined) throw missing('pluck');
  const { pluck } = pluckModule;
  const calls = [
    { call_id: 'call_1', name: 'calculator', attempts: 2 },
    { call_id: 'call_2', name: 'save_note', attempts: 1 },
  ];
  const names = call("pluck(calls, 'name')", R1, () => pluck(calls, 'name'));
  expect(names, `pluck(calls, 'name') 的返回值不对。${R1}`).toEqual(['calculator', 'save_note']);
  const empty = call('pluck([], …)', R1, () => pluck([], 'name' as never));
  expect(empty, `pluck([], …) 应当返回空数组。${R1}`).toEqual([]);
});

test('练习 2：pluck 的返回值类型就是该字段的类型', () =>
  judgeTypes(pluckFile, R1, {
    code: `import { pluck } from 'learner';
${CALLS}
const names = pluck(calls, 'name');`,
    names: ['names'],
    expected: 'names 是 string[]',
  }));

test('练习 2：pluck 传入不存在的字段名时报类型错误', () => judgeTypes(pluckKeyFile, R1));

test('练习 3：ArgsOf 取出函数参数的类型，不是函数时得到 never', () =>
  judgeTypes(argsFile, R2, {
    code: `import type { ArgsOf } from 'learner';
${ARGS_CASES}
declare const a: ArgsOf<typeof getWeather>;
declare const b: ArgsOf<string>;
const fromGetWeather = a;
const fromString = b;`,
    names: ['fromGetWeather', 'fromString'],
    expected: 'fromGetWeather 是 { city: string; }；fromString 是 never',
  }));

test('练习 4：HandlerMap 以事件名为键，每个回调的参数是对应的事件', () =>
  judgeTypes(handlerFile, R2));
