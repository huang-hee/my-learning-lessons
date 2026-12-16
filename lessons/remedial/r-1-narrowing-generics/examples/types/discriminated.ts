/* eslint-disable @typescript-eslint/no-unsafe-return -- fromLoose 故意写错，看它报不报类型错误 */
// 可辨识联合：判断 type 能不能顺带收窄 data，取决于类型怎么写。
// 运行：node examples/inspect.ts examples/types/discriminated.ts

// region loose
type EventType = 'message.delta' | 'run.failed';

/** type 和 data 各是一个联合，两者的对应关系没写进类型 */
interface LooseEvent {
  type: EventType;
  data: { delta: string } | { error: { code: string } };
}

export function fromLoose(event: LooseEvent): string {
  if (event.type === 'message.delta') {
    const data = event.data; // 看类型
    return data.delta;
  }
  return '';
}
// endregion loose

// region strict
/** 每个成员自带字面量的 type：type 是判别字段 */
type StrictEvent =
  | { type: 'message.delta'; data: { delta: string } }
  | { type: 'run.failed'; data: { error: { code: string } } };

export function fromStrict(event: StrictEvent): string {
  if (event.type === 'message.delta') {
    const data = event.data; // 看类型
    return data.delta;
  }
  const rest = event; // 看类型
  return rest.data.error.code;
}
// endregion strict
