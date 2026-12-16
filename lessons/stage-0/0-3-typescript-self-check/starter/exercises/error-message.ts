// 练习 1：catch 到的值是 unknown，从里面取出给人看的说明。

// region starter
/** Error 取 message；字符串原样返回；带字符串 message 字段的对象取它；其余返回「未知错误」 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '未知错误';
}
// endregion starter
