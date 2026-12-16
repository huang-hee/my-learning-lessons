// 第 12 题：Readonly 管到哪一层。

// region question
type DeltaEvent = Readonly<{
  type: 'message.delta';
  data: { delta: string };
}>;

declare const event: DeltaEvent;
event.data = { delta: '你' }; // ①
event.data.delta = '你'; // ②
// endregion question
