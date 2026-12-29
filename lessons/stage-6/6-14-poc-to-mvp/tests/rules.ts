import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Chance from '../solution/src/chance.ts';
import type { Plan } from '../solution/src/forms.ts';
import type * as Judge from '../solution/src/index.ts';

/** 判题各条要求共用的断言，失败说明写成三段 */

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/** 导入学习者的一个文件；文件本身有错时说清是哪个文件 */
async function load<T>(file: string): Promise<T> {
  try {
    return (await import(join(target, 'src', file))) as T;
  } catch (error) {
    fail(`src/${file} 没能加载，先改掉文件里的错误`, '可以导入的 TypeScript 文件', String(error));
  }
}

export const loadJudge = () => load<typeof Judge>('index.ts');
export const loadChance = () => load<typeof Chance>('chance.ts');

/** 计划里必须有的字段，内层的写成「外层.内层」 */
const FIELDS = [
  ...['question', 'usableWhen', 'startAt', 'endAt', 'reviewAt', 'team', 'topic'],
  ...['minStandard', 'targetPercent', 'exceptions', 'rerun'],
  ...['events', 'owner', 'withinMinutes', 'first', 'next'].map((key) => `critical.${key}`),
  ...['metric', 'before', 'unit', 'source', 'again'].map((key) => `baseline.${key}`),
  ...['first', 'second', 'decider'].map((key) => `reviewers.${key}`),
  ...['stop', 'hold', 'iterate', 'pilot'].flatMap((key) => [
    `exits.${key}.owner`,
    `exits.${key}.action`,
  ]),
  'exits.hold.keepsTarget',
  'exits.iterate.limit',
  ...['users', 'perDay', 'days'].map((key) => `pilot.${key}`),
];

/** 其中要写成数组的 */
const LISTS = ['exceptions', 'critical.events', 'rerun', 'pilot.users'];

export async function loadPlan(): Promise<Plan> {
  const { plan } = await load<{ plan: Plan }>('plan.ts');
  const read = (path: string) =>
    path
      .split('.')
      .reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], plan);
  const missing = FIELDS.filter((path) => read(path) === undefined);
  requireThat(
    missing.length === 0,
    'src/plan.ts 的 plan 漏写了字段，编辑器里 plan 的位置应该有类型错误',
    'src/forms.ts 里 Plan 的字段都写上',
    `缺 ${missing.join('、')}`,
  );
  for (const path of LISTS) {
    requireThat(
      Array.isArray(read(path)),
      `src/plan.ts 里的 ${path} 要写成数组，只有一项也要加方括号`,
      path === 'pilot.users' ? "['姓名']" : '[{ … }]',
      read(path),
    );
  }
  return plan;
}

function display(value: unknown): string {
  if (value === undefined) return '没有填写';
  if (value === '') return '空白';
  return typeof value === 'string' ? value : inspect(value, { breakLength: Infinity, depth: 4 });
}

export function fail(what: string, expected: unknown, actual: unknown): never {
  throw new Error(`${what}\n期望：${display(expected)}\n实际：${display(actual)}`);
}

/** 一条要求。被测代码自己抛出的错误，改写成学习者看得懂的说明 */
export function requirement(name: string, run: () => Promise<void>): void {
  test(name, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof Error && error.message.includes('\n期望：')) throw error;
      fail(
        '函数抛出了错误，或者 src/plan.ts 里有字段写错了类型，编辑器里对应的位置应该有类型错误',
        '函数正常返回，计划按 src/forms.ts 里的类型填写',
        String(error),
      );
    }
  });
}

export function requireThat(
  condition: boolean,
  what: string,
  expected: unknown,
  actual: unknown,
): asserts condition {
  if (!condition) fail(what, expected, actual);
}

export function equal(actual: unknown, expected: unknown, what: string): void {
  requireThat(isDeepStrictEqual(actual, expected), what, expected, actual);
}

const PLACEHOLDER =
  /^(?:无|暂无|没有|待定|待补|待确认|未知|不详|同上|略|tbd|todo|n\/a|[x×？?\-—.。…]+)$/iu;

/** 自由填写的文字：只看有没有写，不判断意思。整格是占位词，或者短到说不清事情，都算没写 */
export function prose(value: unknown, where: string, min = 4): void {
  const text = typeof value === 'string' ? value.trim() : '';
  requireThat(
    text.length >= min && !PLACEHOLDER.test(text) && new Set(text).size > 1,
    `${where} 还没有写，不能留空或用占位词`,
    `至少 ${min} 个字的具体内容`,
    value,
  );
}

/** 范围说明「参加的人」一节里的姓名 */
export const people = ['沈国平', '陈立', '孙倩', '林悦'] as const;

/** 去掉空白再认姓名，姓和名之间多了空格也是同一个人 */
export const flat = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s/gu, '') : '';

/** 我方的人没有姓名，写成「我方」加职务 */
export const isOurs = (value: unknown) => /^我方\P{L}*\p{L}/u.test(flat(value));

/** 同一个人可以写成「陈立」「调度员陈立」，认人只看姓名；我方的人没有姓名，按写法区分 */
export const person = (value: unknown) =>
  people.find((name) => flat(value).includes(name)) ?? flat(value);

/** 选项字段只能写 src/forms.ts、src/case.ts 里列出的几个值 */
export function oneOf(value: unknown, options: readonly string[], where: string): void {
  requireThat(
    options.some((option) => option === value),
    `${where} 只能从固定的几个值里选`,
    options.join('、'),
    value,
  );
}

/** 这些字样表示换了人、不止一个人，或者由别人代办 */
const OTHERS = /我方|代|替|和|及|与|或|等|全部|所有/u;

/** 这一格写的是不是这一个人。只看出现了谁的姓名，职务、片区、标点和称呼怎么写都可以 */
export function only(value: unknown, name: (typeof people)[number]): boolean {
  const found = people.filter((each) => flat(value).includes(each));
  return found.length === 1 && found[0] === name && !OTHERS.test(flat(value));
}

/** 姓名写得不对时，提示里附上的格式说明 */
export const FORMAT = '一格写一个人，只写姓名，或者姓名加职务、片区，例如「调度员陈立」';

export function owner(value: unknown, where: string): void {
  requireThat(
    people.some((name) => flat(value).includes(name)) || isOurs(value),
    `${where} 要写到具体的人`,
    `范围说明里参加的人（${people.join('、')}），或以「我方」开头，后面写职务`,
    value,
  );
}

/** 真实存在的日期，写成 2026-08-07 这样 */
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export function minutes(value: unknown, limit: number, where: string): void {
  requireThat(
    typeof value === 'number' && value > 0 && value <= limit,
    `${where} 的时限和范围说明对不上`,
    `大于 0、不超过 ${limit} 分钟`,
    value,
  );
}
