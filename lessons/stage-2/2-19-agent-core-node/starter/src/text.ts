/**
 * 按 Unicode 码点计算长度，与规格一致。
 * JavaScript 的 length 按 UTF-16 码元计，一个表情会算成 2；展开成数组后每个码点算 1。
 */
export function characterCount(value: string): number {
  return [...value].length;
}

/**
 * JSON 值里的字符串（含字段名）是否都是合法的文字。
 * JSON 里的 `\ud83d` 这类转义能写出落单的代理项，它不是合法的文字，存进数据库会变样。
 */
export function isWellFormed(value: unknown): boolean {
  if (typeof value === 'string') return value.isWellFormed();
  if (typeof value !== 'object' || value === null) return true;
  return Object.entries(value).every(([key, item]) => key.isWellFormed() && isWellFormed(item));
}
