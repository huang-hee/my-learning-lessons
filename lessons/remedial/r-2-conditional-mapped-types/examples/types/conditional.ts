/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的类型只为用 inspect.ts 查看 */
// 条件类型：infer 取出一部分；遇到联合时逐个成员计算再合起来。
// 运行：node examples/inspect.ts examples/types/conditional.ts

import type {
  AgentEvent,
  MessageDelta,
  RunStarted,
  ToolRequested,
} from '../../solution/src/events.ts';

// region infer
/** 有 data 字段就取出它的类型，没有就是 never */
type DataOf<E> = E extends { data: infer D } ? D : never;

type ToolData = DataOf<ToolRequested>; // 看类型
type NotAnEvent = DataOf<string>; // 看类型
// endregion infer

// region distribute
/** 与内置的 Extract<E, { type: 'tool.requested' }> 是同一个写法 */
type OnlyRequested<E> = E extends { type: 'tool.requested' } ? E : never;

type Step1 = OnlyRequested<RunStarted>; // 看类型
type Step2 = OnlyRequested<MessageDelta>; // 看类型
type Step3 = OnlyRequested<ToolRequested>; // 看类型
type Whole = OnlyRequested<AgentEvent>; // 看类型
type AllData = DataOf<RunStarted | MessageDelta>; // 看类型
// endregion distribute

// region no-distribute
/** 两边各套一层方括号：联合作为整体参与判断，不再拆开 */
type OnlyRequestedWhole<E> = [E] extends [{ type: 'tool.requested' }] ? E : never;

type WholeResult = OnlyRequestedWhole<AgentEvent>; // 看类型
type SingleResult = OnlyRequestedWhole<ToolRequested>; // 看类型
// endregion no-distribute

// region never
type IsTool<T> = T extends `tool.${string}` ? true : false;

type Mixed = IsTool<'tool.requested' | 'run.started'>; // 看类型
type FromNever = IsTool<never>; // 看类型
// endregion never
