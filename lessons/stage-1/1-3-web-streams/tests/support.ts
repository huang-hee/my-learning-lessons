import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export function targetFile(name: string): string {
  return join(target, 'src', name);
}

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示。 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}
