// 网关和客户端之间的消息：类型定义和客户端消息的解析。格式见规格第 4 节。

// region 消息类型
export type Topic = { kind: 'run'; id: string } | { kind: 'session'; id: string };

export type ClientMessage =
  | { type: 'subscribe'; id: string; topic: Topic; topicText: string; lastSeq: number }
  | { type: 'unsubscribe'; id: string }
  | { type: 'ping' };

export type ErrorCode =
  | 'invalid_message'
  | 'invalid_topic'
  | 'duplicate_subscription'
  | 'unknown_subscription'
  | 'too_many_subscriptions'
  | 'not_found'
  | 'invalid_cursor'
  | 'upstream_unavailable';

export type UnsubscribeReason = 'client' | 'ended' | 'upstream_unavailable';

/** 一个事件：任务主题原样取自上游信封的 seq、type、at、data */
export interface TopicEvent {
  seq: number;
  event: string;
  at: string;
  data: Record<string, unknown>;
}

export type ServerMessage =
  | { type: 'subscribed'; id: string; topic: string; last_seq: number }
  | ({ type: 'event'; id: string } & TopicEvent)
  | { type: 'presence'; id: string; count: number }
  | { type: 'unsubscribed'; id: string; reason: UnsubscribeReason; last_seq: number }
  | { type: 'resync_required'; id: string; last_seq: number }
  | { type: 'error'; id?: string; code: ErrorCode; message: string }
  | { type: 'pong' };
// endregion 消息类型

// region 解析
export type ParseResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; id?: string; code: 'invalid_message' | 'invalid_topic'; message: string };

const SUBSCRIPTION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOPIC = /^(run|session):([A-Za-z0-9_-]{1,128})$/;

export function parseTopic(value: unknown): Topic | null {
  if (typeof value !== 'string') return null;
  const match = TOPIC.exec(value);
  if (match === null) return null;
  return { kind: match[1] === 'run' ? 'run' : 'session', id: match[2]! };
}

/** 解析一条文本消息。不认识的字段忽略；能读出字符串 id 时，出错也带上它。 */
export function parseClientMessage(text: string): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: 'invalid_message', message: '消息不是合法的 JSON' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, code: 'invalid_message', message: '消息应为 JSON 对象' };
  }
  const record = value as Record<string, unknown>;
  const id = typeof record['id'] === 'string' ? record['id'] : undefined;
  const fail = (code: 'invalid_message' | 'invalid_topic', message: string): ParseResult =>
    id === undefined ? { ok: false, code, message } : { ok: false, id, code, message };

  switch (record['type']) {
    case 'ping':
      return { ok: true, message: { type: 'ping' } };
    case 'unsubscribe':
      if (id === undefined || !SUBSCRIPTION_ID.test(id)) {
        return fail('invalid_message', 'id 应为 1～64 个字母、数字、_ 或 -');
      }
      return { ok: true, message: { type: 'unsubscribe', id } };
    case 'subscribe': {
      if (id === undefined || !SUBSCRIPTION_ID.test(id)) {
        return fail('invalid_message', 'id 应为 1～64 个字母、数字、_ 或 -');
      }
      const lastSeq = record['last_seq'] ?? 0;
      if (typeof lastSeq !== 'number' || !Number.isSafeInteger(lastSeq) || lastSeq < 0) {
        return fail('invalid_message', 'last_seq 应为不小于 0 的整数');
      }
      const topic = parseTopic(record['topic']);
      if (topic === null) {
        return fail('invalid_topic', 'topic 应为 run:<任务 id> 或 session:<会话 id>');
      }
      return {
        ok: true,
        message: { type: 'subscribe', id, topic, topicText: `${topic.kind}:${topic.id}`, lastSeq },
      };
    }
    default:
      return fail('invalid_message', 'type 缺失或不认识，可用的有 subscribe、unsubscribe、ping');
  }
}
// endregion 解析
