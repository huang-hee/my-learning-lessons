// 示例组件里调用 trace 记一笔，examples/principles.mjs 读出来打印
const entries: string[] = [];

export function trace(entry: string): void {
  entries.push(entry);
}

export function takeTrace(): string[] {
  return entries.splice(0);
}
