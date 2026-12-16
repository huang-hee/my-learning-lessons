// 第 5 题：字面量类型什么时候被放宽成 string。

// region question
type EventType = 'run.started' | 'tool.requested' | 'tool.completed';
declare function subscribe(type: EventType): void;

const wanted = ['tool.requested', 'tool.completed'];
for (const type of wanted) subscribe(type); // ①

const wantedConst = ['tool.requested', 'tool.completed'] as const;
for (const type of wantedConst) subscribe(type); // ②

const options = { type: 'run.started' };
subscribe(options.type); // ③
// endregion question
