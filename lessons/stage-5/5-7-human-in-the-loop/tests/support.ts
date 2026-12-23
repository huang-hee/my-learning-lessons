import { sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';

class Unmet extends Error {}

export function show(value: unknown): string {
  if (value === undefined || value === null) return '没有';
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
        `练习代码抛出了异常${place}\n期望：操作完成，页面照常显示\n实际：${message.split('\n')[0]}`,
        { cause: error },
      );
    }
  });
}
