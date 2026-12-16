// 一轮回复：模型 → 工具 → 模型，边生成边以 SSE 发给客户端，最后存进数据库。
// 这个文件是现成的，练习里不用改；看它在哪里调用了 tracing 和 metrics。

// region imports
import type { AgentMetrics, Turn } from './agent-metrics.ts';
import { requestLog, type Log } from './context.ts';
import { errorBody, logUnexpected, toAppError } from './error-handler.ts';
import type { ChatModel, Db, ModelMessage, StoredMessage, ToolClient } from './fakes.ts';
import type { Tracing } from './tracing.ts';

export interface ChatDeps {
  db: Db;
  model: ChatModel;
  tools: ToolClient;
  tracing: Tracing;
  metrics: AgentMetrics;
  log: Log;
}

export interface TurnInput {
  sessionId: string;
  history: StoredMessage[];
  content: string;
  turn: Turn;
}
// endregion imports

const MAX_ROUNDS = 3;

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// region reply-events
export async function* replyEvents(input: TurnInput, deps: ChatDeps): AsyncGenerator<string> {
  const { sessionId, history, content, turn } = input;
  const { db, model, tracing, log } = deps;
  const messages: ModelMessage[] = [...history, { role: 'user', content }];
  let reply = '';
  try {
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const calls: { name: string; input: string }[] = [];
      // 模型的流有多长，这个 span 就有多长
      const events = tracing.traceStream('model.stream', model.stream(messages), { round });
      for await (const event of events) {
        if (event.type === 'text') {
          reply += event.text;
          turn.text(event.text.length);
          yield sseEvent('delta', { text: event.text });
        } else if (event.type === 'tool_call') {
          calls.push(event);
        } else {
          turn.usage(event);
        }
      }
      if (calls.length === 0) break;
      for (const call of calls) {
        messages.push({ role: 'tool', content: await callTool(call.name, call.input, deps) });
      }
    }
    const saved: StoredMessage = { role: 'assistant', content: reply };
    await tracing.withSpan('db.saveMessage', () => db.saveMessage(sessionId, saved));
    requestLog(log).info({ reply: { chars: reply.length, content: reply } }, '回复完成');
    yield sseEvent('done', {});
  } catch (thrown) {
    // 响应头已经发出，改不了状态码：发一条 error 事件（2.8 讲过）
    const error = toAppError(thrown);
    logUnexpected(requestLog(log), error);
    yield sseEvent('error', errorBody(error));
  } finally {
    turn.end(); // 正常发完、出错、客户端断开都会走到这里
  }
}
// endregion reply-events

// region call-tool
/** 工具失败不让整轮失败：把错误告诉模型，让它换个说法回答 */
async function callTool(name: string, input: string, deps: ChatDeps): Promise<string> {
  const { tools, tracing, metrics, log } = deps;
  const call = metrics.startTool(name);
  try {
    const result = await tracing.withSpan(`tool.${name}`, () => tools.call(name, input));
    call.end('ok');
    return result;
  } catch (thrown) {
    call.end('error');
    requestLog(log).warn({ err: thrown, tool: name }, '工具调用失败');
    return `工具出错：${thrown instanceof Error ? thrown.message : String(thrown)}`;
  }
}
// endregion call-tool
