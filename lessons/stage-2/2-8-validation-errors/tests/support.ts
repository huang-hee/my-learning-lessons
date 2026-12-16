import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

export function targetFile(relative: string): string {
  return join(target, 'src', ...relative.split('/'));
}

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

/**
 * 导入学习者的文件。文件还没建、或导入时就出错，都给出能看懂的说明。
 * 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致。
 */
export async function load<T>(relative: string, step: string): Promise<T> {
  const file = targetFile(relative);
  check(
    existsSync(file),
    `还没有 src/${relative}，${step}`,
    `有 src/${relative}`,
    '找不到这个文件',
  );
  try {
    return (await import(file)) as T;
  } catch (error) {
    const text = error instanceof Error ? `${error.name}：${error.message}` : String(error);
    throw new Error(
      `导入 src/${relative} 时出错了，先让它能正常加载\n期望：文件能正常导入\n实际：${text}`,
      { cause: error },
    );
  }
}

/** 取模块里的一个导出，没有时说明缺的是哪个名字 */
export function exported<T>(module: Record<string, unknown>, name: string, file: string): T {
  const value = module[name];
  check(
    value !== undefined,
    `src/${file} 没有导出 ${name}`,
    `export function ${name}(…)`,
    `导出的名字只有：${Object.keys(module).join('、') || '（没有导出）'}`,
  );
  return value as T;
}

export const API_KEYS: ReadonlyMap<string, string> = new Map([
  ['key-alice', 'user_alice'],
  ['key-bob', 'user_bob'],
]);

export function auth(user: 'alice' | 'bob'): Record<string, string> {
  return { authorization: `Bearer key-${user}` };
}

export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}：${error.message}` : String(error);
}
