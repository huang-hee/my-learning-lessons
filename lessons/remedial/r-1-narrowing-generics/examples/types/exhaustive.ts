// 穷尽检查：联合里新加了 run.cancelled，三种写法谁能发现漏处理。
// 运行：node examples/inspect.ts examples/types/exhaustive.ts

// region run-event
type RunEvent =
  | { type: 'run.started' }
  | { type: 'run.completed'; data: { output: string } }
  | { type: 'run.cancelled' }; // 新加的成员
// endregion run-event

// region no-return-type
export function label(event: RunEvent) {
  switch (event.type) {
    case 'run.started':
      return '开始';
    case 'run.completed':
      return '完成';
  }
}
export const text = label({ type: 'run.cancelled' }); // 看类型
// endregion no-return-type

// region return-type
export function labelWithReturnType(event: RunEvent): string {
  switch (event.type) {
    case 'run.started':
      return '开始';
    case 'run.completed':
      return '完成';
  }
}
// endregion return-type

// region assert-never
function assertNever(value: never): never {
  throw new Error(`没有处理的事件：${JSON.stringify(value)}`);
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
// endregion assert-never
