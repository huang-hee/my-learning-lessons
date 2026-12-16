/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的变量只为用 inspect.ts 查看类型 */
// 泛型：参数怎么推断出来，约束管什么，哪些写法只是换了个样子的 as。
// 运行：node examples/inspect.ts examples/types/generics.ts

import { pickEvents, type AgentEvent } from '../../solution/src/events.ts';

declare const events: AgentEvent[];

// region pick
export const requested = pickEvents(events, 'tool.requested'); // 看类型
export const finished = pickEvents(events, Math.random() > 0.5 ? 'run.completed' : 'run.failed'); // 看类型
// endregion pick

// region widening
const wanted = ['tool.requested', 'tool.completed']; // 看类型
for (const type of wanted) pickEvents(events, type);

const wantedConst = ['tool.requested', 'tool.completed'] as const; // 看类型
for (const type of wantedConst) pickEvents(events, type);

const single = 'tool.requested'; // 看类型
const options = { type: 'tool.requested' }; // 看类型
// endregion widening

// region index-access
function getField<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key];
}
const call = { call_id: 'call_1', name: 'calculator', attempts: 2 };
export const name = getField(call, 'name'); // 看类型
export const either = getField(call, Math.random() > 0.5 ? 'name' : 'attempts'); // 看类型
getField(call, 'nmae');
// endregion index-access

// region subtype
interface RetryOptions {
  retries: number;
}
export function defaults<T extends RetryOptions>(): T {
  return { retries: 3 };
}
// endregion subtype

// region return-only
interface ToolCall {
  call_id: string;
  name: string;
}
/** T 只出现在返回值上：调用方写什么，返回值就是什么 */
function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}
export const parsed = parseJson<ToolCall>('{"id": 1}'); // 看类型
// endregion return-only
