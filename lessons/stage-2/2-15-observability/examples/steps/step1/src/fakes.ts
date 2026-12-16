// 假的数据库、模型和工具客户端：延迟可以调，不用真的 PostgreSQL 和模型服务。
// 这个文件是现成的，练习里不用改。各层照常写日志，有几处把不该进日志的东西也写了进去。

import { setTimeout as delay } from 'node:timers/promises';
import { requestLog, type Log } from './context.ts';

// region sleep
/** 各层用它来「花时间」。step 说明是哪一步在等，判题和示例可以换成假时钟、或者在某一步停住 */
export type Sleep = (ms: number, step: string) => Promise<void>;

export const realSleep: Sleep = (ms) => delay(ms);
// endregion sleep

// region db
export interface StoredMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface Db {
  loadHistory(sessionId: string): Promise<StoredMessage[]>;
  saveMessage(sessionId: string, message: StoredMessage): Promise<void>;
}

export interface FakeDbOptions {
  log: Log;
  sleep?: Sleep;
  /** 每次查询花多少毫秒 */
  queryMs?: number;
  /** 返回 true 的会话，读历史时报「连不上数据库」 */
  fail?: (sessionId: string) => boolean;
}

export function createFakeDb({
  log,
  sleep = realSleep,
  queryMs = 20,
  fail = () => false,
}: FakeDbOptions): Db {
  const sessions = new Map<string, StoredMessage[]>();
  return {
    async loadHistory(sessionId) {
      await sleep(queryMs, 'db.loadHistory');
      if (fail(sessionId)) {
        const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
          code: 'ECONNREFUSED',
        });
        throw new Error('读取历史消息失败', { cause });
      }
      const history = sessions.get(sessionId) ?? [];
      requestLog(log).debug({ sessionId, rows: history.length }, '读取历史消息');
      return history;
    },
    async saveMessage(sessionId, message) {
      await sleep(queryMs, 'db.saveMessage');
      sessions.set(sessionId, [...(sessions.get(sessionId) ?? []), message]);
      requestLog(log).debug({ sessionId, role: message.role }, '保存消息');
    },
  };
}
// endregion db

// region model
export type ModelMessage = { role: 'user' | 'assistant' | 'tool'; content: string };

export type ModelEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; name: string; input: string }
  | { type: 'usage'; input: number; output: number };

export interface ChatModel {
  readonly name: string;
  stream(messages: readonly ModelMessage[]): AsyncIterable<ModelEvent>;
}

export interface FakeModelOptions {
  log: Log;
  apiKey: string;
  sleep?: Sleep;
  name?: string;
  /** 第一轮：想好要调用工具花的时间 */
  planMs?: number;
  /** 第二轮：拿到工具结果后，到吐出第一段文字的时间 */
  firstTokenMs?: number;
  /** 之后每段文字之间的间隔 */
  chunkMs?: number;
}

/** 第一轮让调用 search 工具，第二轮根据工具结果分几段吐出回答 */
export function createFakeModel({
  log,
  apiKey,
  sleep = realSleep,
  name = 'fake-model',
  planMs = 80,
  firstTokenMs = 150,
  chunkMs = 40,
}: FakeModelOptions): ChatModel {
  const config = { name, baseUrl: 'https://llm.example.com/v1', apiKey };
  return {
    name,
    async *stream(messages) {
      requestLog(log).info({ model: config, messages: messages.length }, '调用模型');
      const input = messages.reduce((sum, message) => sum + message.content.length, 0);
      const last = messages.at(-1);
      if (last?.role === 'user') {
        await sleep(planMs, 'model.plan');
        yield { type: 'tool_call', name: 'search', input: last.content };
        yield { type: 'usage', input, output: 12 };
        return;
      }
      const answer = last?.content.startsWith('工具出错')
        ? '搜索暂时用不了，我先凭已有的资料回答：这个问题可以从三个方面来看。'
        : `根据搜索结果，${last?.content ?? ''}。还有什么想了解的？`;
      await sleep(firstTokenMs, 'model.firstToken');
      for (let at = 0; at < answer.length; at += 8) {
        if (at > 0) await sleep(chunkMs, 'model.chunk');
        yield { type: 'text', text: answer.slice(at, at + 8) };
      }
      yield { type: 'usage', input, output: answer.length };
    },
  };
}
// endregion model

// region tools
export interface ToolClient {
  call(name: string, input: string): Promise<string>;
}

export interface ToolClientOptions {
  log: Log;
  /** 工具服务的地址，比如 http://127.0.0.1:5471 */
  baseUrl: string;
  token: string;
  /** 发请求前加工请求头：接上链路追踪后，在这里加上 traceparent */
  injectHeaders?: (headers: Record<string, string>) => Record<string, string>;
}

/** 工具在另一个服务里：POST {baseUrl}/tools/{name}，请求体 {"input": "…"}，返回 {"result": "…"} */
export function createToolClient({
  log,
  baseUrl,
  token,
  injectHeaders = (headers) => headers,
}: ToolClientOptions): ToolClient {
  return {
    async call(name, input) {
      const url = `${baseUrl}/tools/${name}`;
      const headers = injectHeaders({
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      });
      requestLog(log).info({ tool: { name, url, headers } }, '调用工具');
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ input }),
      });
      if (!response.ok) throw new Error(`工具 ${name} 返回了 ${response.status}`);
      const { result } = (await response.json()) as { result: string };
      return result;
    },
  };
}
// endregion tools
