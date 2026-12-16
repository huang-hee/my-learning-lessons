/** 没有名字时的称呼 */
const FALLBACK_NAME = '同学';

// region greet
export function greet(name: string): string {
  // 先去空白再判断：只有空格的名字也算没填
  const trimmed = name.trim();
  return `你好，${trimmed === '' ? FALLBACK_NAME : trimmed}！`;
}
// endregion greet
