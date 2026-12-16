// 第 3 题：联合里新加了一个成员，哪种写法能在编译时发现漏处理。

// region question
type RunEvent =
  | { type: 'run.started' }
  | { type: 'run.completed'; data: { output: string } }
  | { type: 'run.cancelled' }; // 新加的成员

function assertNever(value: never): never {
  throw new Error(`没有处理：${JSON.stringify(value)}`);
}

export function label(event: RunEvent) {
  switch (event.type) {
    case 'run.started':
      return '开始';
    case 'run.completed':
      return '完成';
  }
}

export function labelWithReturnType(event: RunEvent): string {
  switch (event.type) {
    case 'run.started':
      return '开始';
    case 'run.completed':
      return '完成';
  }
}

export function labelChecked(event: RunEvent): string {
  switch (event.type) {
    case 'run.started':
      return '开始';
    case 'run.completed':
      return '完成';
    default:
      return assertNever(event);
  }
}
// endregion question
