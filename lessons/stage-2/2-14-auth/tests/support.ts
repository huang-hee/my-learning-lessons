import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export function targetFile(name: string): string {
  return join(target, name);
}

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.constructor.name}：${error.message}` : String(error);
}

/** 调用被测代码；抛错时按三段说明报出来 */
export async function call<T>(what: string, run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new Error(`调用 ${what} 时抛出了错误\n期望：正常返回\n实际：${describeError(error)}`, {
      cause: error,
    });
  }
}

/** Set-Cookie 里名为 name 的那一条：值和属性（属性名小写） */
export function findCookie(
  setCookie: string | string[] | undefined,
  name: string,
): { value: string; attrs: Map<string, string>; raw: string } | undefined {
  const all = setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const raw of all) {
    const [pair = '', ...rest] = raw.split(';');
    const at = pair.indexOf('=');
    if (pair.slice(0, at).trim() !== name) continue;
    const attrs = new Map<string, string>();
    for (const part of rest) {
      const eq = part.indexOf('=');
      const key = (eq === -1 ? part : part.slice(0, eq)).trim().toLowerCase();
      attrs.set(key, eq === -1 ? '' : part.slice(eq + 1).trim());
    }
    return { value: pair.slice(at + 1).trim(), attrs, raw };
  }
  return undefined;
}
