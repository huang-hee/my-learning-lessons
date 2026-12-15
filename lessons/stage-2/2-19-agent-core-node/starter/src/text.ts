/**
 * 按 Unicode 码点计算长度，与规格一致。
 * JavaScript 的 length 按 UTF-16 码元计，一个表情会算成 2；展开成数组后每个码点算 1。
 */
export function characterCount(value: string): number {
  return [...value].length;
}
