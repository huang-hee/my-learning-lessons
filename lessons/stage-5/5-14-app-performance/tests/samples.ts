import type { AgentEvent } from '../solution/src/projection/events.ts';

type Of<Type extends AgentEvent['type']> = Extract<AgentEvent, { type: Type }>;

function event<Type extends AgentEvent['type']>(
  seq: number,
  type: Type,
  data: Of<Type>['data'],
): Of<Type> {
  const at = new Date(Date.parse('2026-01-01T08:00:00.000Z') + seq * 100).toISOString();
  return { seq, run_id: 'run_t', at, type, data } as unknown as Of<Type>;
}

export const events = (seq: number) => [event(seq, 'run.started', {})];
export const finished = (seq: number) => [event(seq, 'run.completed', { output: '完成' })];
export const delta = (seq: number, text: string) =>
  event(seq, 'message.delta', { message_id: 'answer', delta: text });
export const step = (seq: number, call_id: string) => [
  event(seq, 'tool.requested', { call_id, name: 'search_docs', arguments: { query: call_id } }),
  event(seq + 1, 'tool.completed', { call_id, result: { text: call_id } }),
];
