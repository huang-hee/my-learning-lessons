// 练习 2：从一组对象里取出同一个字段，返回值的类型要跟着字段走。

// region starter
/** pluck(calls, 'name') 返回每一项的 name，类型是 name 字段的类型组成的数组 */
export function pluck(items: readonly Record<string, unknown>[], key: string): unknown[] {
  return items.map((item) => item[key]);
}
// endregion starter
