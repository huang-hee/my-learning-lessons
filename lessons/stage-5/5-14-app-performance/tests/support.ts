import { sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';

class Unmet extends Error {}

export function show(value: unknown): string {
  if (value === undefined) return '没有';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string') return value === '' ? '空' : `「${value}」`;
  return JSON.stringify(value);
}

/** 三段式说明；where 写要改的文件 */
export function unmet(what: string, expected: string, actual: string, where: string): never {
  throw new Unmet(`${what}（改 ${where}）\n期望：${expected}\n实际：${actual}`);
}

export function check(actual: unknown, expected: unknown, what: string, where: string): void {
  if (!isDeepStrictEqual(actual, expected)) unmet(what, show(expected), show(actual), where);
}

/** 找出第一处不同的字段。整段 JSON 看不出差在哪 */
function difference(
  actual: unknown,
  expected: unknown,
  path = '',
): { path: string; actual: unknown; expected: unknown } | null {
  if (isDeepStrictEqual(actual, expected)) return null;
  const both = [actual, expected];
  if (both.some((value) => typeof value !== 'object' || value === null)) {
    return { path, actual, expected };
  }
  const [left, right] = both as [Record<string, unknown>, Record<string, unknown>];
  if (Array.isArray(left) && Array.isArray(right) && left.length !== right.length) {
    return { path: `${path}（条数）`, actual: left.length, expected: right.length };
  }
  for (const key of new Set([...Object.keys(right), ...Object.keys(left)])) {
    const inner = Array.isArray(left) ? `${path}[${key}]` : path === '' ? key : `${path}.${key}`;
    const found = difference(left[key], right[key], inner);
    if (found) return found;
  }
  return { path, actual, expected };
}

/** 比较两份时间线，只说第一处不同的字段 */
export function same(actual: unknown, expected: unknown, what: string, where: string): void {
  const found = difference(actual, expected);
  if (found) check(found.actual, found.expected, `${what}：字段 ${found.path} 不同`, where);
}

/** 练习代码抛出的异常也写成三段，并指出是练习里的哪一行 */
export function requirement(name: string, target: string, run: () => void | Promise<void>): void {
  test(name, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof Unmet) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? (error.stack ?? '') : '';
      const at = stack.split(target + sep)[1]?.match(/^([^\s:)?]+)[^\s:)]*:(\d+)/);
      const place = at ? `，出错的位置是 ${at[1]} 第 ${at[2]} 行` : '';
      throw new Unmet(
        `练习代码抛出了异常${place}\n期望：处理完这些事件，页面照常显示\n实际：${message.split('\n')[0]}`,
        { cause: error },
      );
    }
  });
}
