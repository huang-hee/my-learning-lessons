// 题目代码里调用 trace 记一笔，examples/run-questions.mjs 读出来核对答案
const entries: string[] = [];

export function trace(entry: string): void {
  entries.push(entry);
}

export function traced(): string[] {
  return [...entries];
}

export function clearTrace(): void {
  entries.length = 0;
}
