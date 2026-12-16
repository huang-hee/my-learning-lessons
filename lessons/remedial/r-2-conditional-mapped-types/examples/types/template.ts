/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的类型只为用 inspect.ts 查看 */
// 模板字面量类型：拼出字符串的类型，也能用 infer 从字符串里取出一段。
// 运行：node examples/inspect.ts examples/types/template.ts

import type { EventType } from '../../solution/src/events.ts';

// region wildcard
/** 'tool.requested' → 'tool.*'；没有点的名字得到 never */
type Wildcard<T extends string> = T extends `${infer Prefix}.${string}` ? `${Prefix}.*` : never;

type One = Wildcard<'tool.requested'>; // 看类型
type NoDot = Wildcard<'cancelled'>; // 看类型
type All = Wildcard<EventType>; // 看类型
// endregion wildcard

// region leftmost
type Split<T> = T extends `${infer Head}.${infer Rest}` ? [Head, Rest] : [T];

type ThreeParts = Split<'run.step.started'>; // 看类型
// endregion leftmost

// region match-prefix
type ToolTypes = Extract<EventType, `tool.${string}`>; // 看类型
type Combined = `${'run' | 'tool'}.${'started' | 'failed'}`; // 看类型
// endregion match-prefix
