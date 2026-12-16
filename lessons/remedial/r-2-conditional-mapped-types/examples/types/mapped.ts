/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的类型只为用 inspect.ts 查看 */
// 映射类型：遍历一组键生成对象类型；用 as 改键，改成 never 的键被丢掉。
// 运行：node examples/inspect.ts examples/types/mapped.ts

import type { AgentEvent } from '../../solution/src/events.ts';

// region event-map
/** 遍历的不是 keyof，而是联合的每个成员；用成员自己的 type 作键 */
type EventMap<E extends { type: string }> = { [Ev in E as Ev['type']]: Ev };

type Table = EventMap<AgentEvent>; // 看类型
type Found = EventMap<AgentEvent>['tool.requested']; // 看类型
// endregion event-map

// region filter-keys
/** as 的结果是 never 时，这个键不出现在结果里 */
type ToolTable = {
  [Ev in AgentEvent as Ev['type'] extends `tool.${string}` ? Ev['type'] : never]: Ev;
}; // 看类型
// endregion filter-keys

// region rename-keys
type Run = { status: string; steps: number };

type Setters<T> = { [K in keyof T & string as `set${Capitalize<K>}`]: (value: T[K]) => void };
type RunSetters = Setters<Run>; // 看类型

type BrokenSetters<T> = { [K in keyof T as `set${Capitalize<K>}`]: (value: T[K]) => void };
// endregion rename-keys
