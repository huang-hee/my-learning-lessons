import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import { flat, people } from './materials.ts';

/** 判题各条要求共用的断言，失败说明写成三段 */

function display(value: unknown): string {
  if (value === undefined) return '没有填写';
  if (value === '') return '空白';
  return typeof value === 'string' ? value : inspect(value, { breakLength: Infinity, depth: 4 });
}

export function fail(what: string, expected: unknown, actual: unknown): never {
  throw new Error(`${what}\n期望：${display(expected)}\n实际：${display(actual)}`);
}

/** 一条要求。表里漏了整个字段时，读它会抛出 TypeError，这里改写成学习者看得懂的说明 */
export function requirement(name: string, run: () => Promise<void>): void {
  test(name, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof Error && error.message.includes('\n期望：')) throw error;
      fail(
        '表里少了判题要读的字段，编辑器里对应的位置应该有类型错误',
        '每一行都填齐 src/forms.ts 里没有标问号的字段',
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

/** 自由填写的文字：不能整格是占位词，也不能短到说不清事情 */
export function prose(value: unknown, where: string, min = 4): void {
  const text = typeof value === 'string' ? value.trim() : '';
  requireThat(
    text.length >= min && !PLACEHOLDER.test(text) && new Set(text).size > 1,
    `${where} 要写清楚，不能留空或用占位词`,
    `至少 ${min} 个字的具体内容`,
    value,
  );
}

/** 选项字段只能写 src/forms.ts、src/case.ts 里列出的几个值 */
export function oneOf(value: unknown, options: readonly string[], where: string): void {
  requireThat(
    options.some((option) => option === value),
    `${where} 只能从固定的几个值里选`,
    options.join('、'),
    value,
  );
}

/** 写的是不是材料里的这个人。空白不影响认人 */
export const isPerson = (value: unknown, name: string) =>
  typeof value === 'string' && flat(value).includes(name);

/** 我方的人材料里没有姓名，写成「我方」加职务或称呼 */
export const isOurs = (value: unknown) =>
  typeof value === 'string' && /^我方\P{L}*\p{L}/u.test(flat(value));

export function owner(value: unknown, where: string): void {
  requireThat(
    people.some((name) => isPerson(value, name)) || isOurs(value),
    `${where} 要写到具体的人`,
    `材料里出现过的姓名（${people.join('、')}），或以「我方」开头，后面写职务`,
    value,
  );
}

/** 最后一场访谈是 6 月 25 日，之后的事情才能安排；这一轮的事也不会排到明年 */
export function date(value: unknown, where: string): void {
  const text = typeof value === 'string' ? value : '';
  const time = /^\d{4}-\d{2}-\d{2}$/u.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  const real = !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
  requireThat(
    real && text > '2026-06-25' && text <= '2026-12-31',
    `${where} 要写成确定的日期`,
    '访谈结束（2026-06-25）之后、2026 年底之前的日期，写成 2026-07-03 这样',
    value,
  );
}

export function unique(values: readonly unknown[], what: string): void {
  const repeated = values.filter((value, index) => values.indexOf(value) !== index);
  equal(repeated, [], `${what}，下面的重复了`);
}
