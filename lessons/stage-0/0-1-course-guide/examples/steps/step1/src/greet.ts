// 「动手写」第 1 步改完时的样子：去掉名字首尾的空白

// region greet
export function greet(name: string): string {
  const trimmed = name.trim();
  return `你好，${trimmed}！`;
}
// endregion greet
