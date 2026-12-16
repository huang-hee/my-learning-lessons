/* eslint-disable @typescript-eslint/no-unsafe-return -- ① 故意写错，看它报不报类型错误 */
// 第 1 题：判断了 type，data 会不会跟着收窄。

// region question
type EventType = 'message.delta' | 'run.failed';

interface LooseEvent {
  type: EventType;
  data: { delta: string } | { error: { code: string } };
}

type StrictEvent =
  | { type: 'message.delta'; data: { delta: string } }
  | { type: 'run.failed'; data: { error: { code: string } } };

export function fromLoose(event: LooseEvent): string {
  return event.type === 'message.delta' ? event.data.delta : ''; // ①
}

export function fromStrict(event: StrictEvent): string {
  return event.type === 'message.delta' ? event.data.delta : ''; // ②
}
// endregion question
