/* eslint-disable @typescript-eslint/require-await -- 判题的仓储放在内存里，没有要等的事 */
// 判题自己组装服务：仓储、模型、日志的输出都换成判题能控制、能检查的。
import type { FastifyInstance } from 'fastify';
import { API_KEYS, auth, exported, load } from './support.ts';

export interface Session {
  id: string;
  ownerId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}
export interface Repository {
  create(session: Session): Promise<void>;
  get(id: string): Promise<Session | null>;
  listByOwner(ownerId: string, page: { limit: number; before?: string }): Promise<Session[]>;
  rename(id: string, title: string, updatedAt: string): Promise<boolean>;
  addMessage(message: Message): Promise<void>;
  listMessages(sessionId: string): Promise<Message[]>;
}
export type Model = (input: { history: Message[]; signal: AbortSignal }) => AsyncIterable<string>;

export function memoryRepository(): Repository & { sessions: Map<string, Session> } {
  const sessions = new Map<string, Session>();
  const messages: Message[] = [];
  return {
    sessions,
    async create(session) {
      if (sessions.has(session.id)) throw new Error('编号已存在');
      sessions.set(session.id, { ...session });
    },
    async get(id) {
      const found = sessions.get(id);
      return found === undefined ? null : { ...found };
    },
    async listByOwner(ownerId, { limit, before }) {
      const cursor =
        before === undefined
          ? null
          : (JSON.parse(Buffer.from(before, 'base64url').toString()) as { u: string; i: string });
      return [...sessions.values()]
        .filter((s) => s.ownerId === ownerId)
        .sort((a, b) =>
          a.updatedAt !== b.updatedAt ? (a.updatedAt < b.updatedAt ? 1 : -1) : a.id < b.id ? 1 : -1,
        )
        .filter(
          (s) =>
            cursor === null ||
            s.updatedAt < cursor.u ||
            (s.updatedAt === cursor.u && s.id < cursor.i),
        )
        .slice(0, limit)
        .map((s) => ({ ...s }));
    },
    async rename(id, title, updatedAt) {
      const found = sessions.get(id);
      if (found === undefined) return false;
      sessions.set(id, { ...found, title, updatedAt });
      return true;
    },
    async addMessage(message) {
      if (!sessions.has(message.sessionId)) throw new Error('会话不存在');
      messages.push({ ...message });
    },
    async listMessages(sessionId) {
      return messages.filter((m) => m.sessionId === sessionId).map((m) => ({ ...m }));
    },
  };
}

/** 一次给一个字的模型 */
export const echo: Model = async function* () {
  yield '好';
  yield '的';
};

interface Built {
  app: FastifyInstance;
  /** 日志的每一行（Fastify 自带的 pino 输出的 JSON） */
  logs: string[];
}

type Factory = (deps: Record<string, unknown>) => unknown;

/** 用学习者的服务和 buildApp 组装，日志写进内存 */
export async function buildJudgeApp(
  options: { repository?: Repository; model?: Model } = {},
): Promise<Built> {
  const serviceModule = await load<Record<string, unknown>>('session-service.ts', '它在起始代码里');
  const replyModule = await load<Record<string, unknown>>('reply-service.ts', '它在起始代码里');
  const appModule = await load<Record<string, unknown>>('app.ts', '它在起始代码里');
  const createSessionService = exported<Factory>(
    serviceModule,
    'createSessionService',
    'session-service.ts',
  );
  const createReplyService = exported<Factory>(
    replyModule,
    'createReplyService',
    'reply-service.ts',
  );
  const buildApp = exported<(options: Record<string, unknown>) => FastifyInstance>(
    appModule,
    'buildApp',
    'app.ts',
  );
  const repository = options.repository ?? memoryRepository();
  let tick = 0;
  let n = 0;
  const sessions = createSessionService({
    repository,
    now: () => new Date(Date.UTC(2031, 0, 1) + (tick += 1) * 1000),
    newId: (prefix: string) => `${prefix}_judge_${(n += 1)}`,
  });
  const replies = createReplyService({ sessions, repository, model: options.model ?? echo });
  const logs: string[] = [];
  const app = buildApp({
    sessions,
    replies,
    apiKeys: API_KEYS,
    logger: { level: 'info', stream: { write: (line: string) => logs.push(line) } },
  });
  return { app, logs };
}

export interface Reply {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
  text: string;
}

export async function call(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  options: {
    payload?: unknown;
    raw?: string;
    headers?: Record<string, string>;
    user?: 'alice' | 'bob';
  } = {},
): Promise<Reply> {
  const response = await app.inject({
    method,
    url,
    headers: {
      ...auth(options.user ?? 'alice'),
      ...(options.raw === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
    ...(options.raw !== undefined
      ? { payload: options.raw }
      : options.payload === undefined
        ? {}
        : { payload: options.payload as Record<string, unknown> }),
  });
  let body: unknown = null;
  try {
    body = response.json();
  } catch {
    // 不是 JSON，留给调用方按原文报
  }
  return { status: response.statusCode, headers: response.headers, body, text: response.body };
}

/** 统一格式：只有 error 一个字段，里面是 code、message，可以有 details */
export function unifiedProblem(reply: Reply, code: string): string | null {
  const body = reply.body as { error?: Record<string, unknown> } | null;
  if (body === null || typeof body !== 'object') return '响应体不是 JSON';
  const keys = Object.keys(body);
  if (
    keys.length !== 1 ||
    keys[0] !== 'error' ||
    typeof body.error !== 'object' ||
    body.error === null
  ) {
    return '响应体应当只有一个 error 字段';
  }
  const error = body.error;
  const extra = Object.keys(error).filter((key) => !['code', 'message', 'details'].includes(key));
  if (extra.length > 0) return `error 里多了 ${extra.join('、')}`;
  if (error['code'] !== code) return `错误码不是 ${code}`;
  if (typeof error['message'] !== 'string' || error['message'] === '')
    return 'message 要是非空字符串';
  return null;
}

export function fieldsOf(reply: Reply): string[] {
  const details = (reply.body as { error?: { details?: { fields?: unknown } } } | null)?.error
    ?.details;
  return Array.isArray(details?.fields)
    ? details.fields.filter((f): f is string => typeof f === 'string')
    : [];
}
