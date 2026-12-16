// 这一节新加的两个接口：带幂等键发起任务、读取会话的对话记录。接口见 projects/agent-core/spec。
// 这个文件是现成的，练习里不用改。
import { authHeaders, readApiError, type AgentApi } from './agentApi.ts';
import type { Run } from './events.ts';

// region message
/** 会话里的一条消息：GET /v1/sessions/{session_id}/messages 返回的 messages[] */
export interface Message {
  id: string;
  /** 这条消息属于哪个任务：user 是任务的输入，assistant、tool 是任务执行中写入的 */
  run_id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /** role 为 tool 时：对应的工具调用和工具名 */
  tool_call_id?: string;
  tool_name?: string;
  created_at: string;
}
// endregion message

// region start-run
export interface StartRunRequest {
  input: string;
  /** 接着已有的会话时传；第一轮不传，服务端新建会话 */
  sessionId: string | null;
  /** 同一次发送的每次重试都带同一个键，服务端据此认出重复的请求，不会建出两个任务 */
  idempotencyKey: string;
}

/**
 * 发起任务。201 是新建的任务；200 是幂等键命中的重放，返回原来那个任务。
 * 失败时抛出 AgentApiError（服务端的错误响应）或 TypeError（网络不通）。
 */
export async function startRun(api: AgentApi, request: StartRunRequest): Promise<Run> {
  const response = await fetch(`${api.baseUrl}/v1/runs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': request.idempotencyKey,
      ...authHeaders(api),
    },
    body: JSON.stringify(
      request.sessionId === null
        ? { input: request.input }
        : { input: request.input, session_id: request.sessionId },
    ),
  });
  if (!response.ok) throw await readApiError(response);
  return ((await response.json()) as { run: Run }).run;
}
// endregion start-run

// region list-messages
/** 读一个会话的全部消息，按写入顺序。会话不存在时抛出 status 为 404 的 AgentApiError */
export async function listMessages(
  api: AgentApi,
  sessionId: string,
  signal?: AbortSignal,
): Promise<Message[]> {
  const response = await fetch(
    `${api.baseUrl}/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
    { headers: authHeaders(api), ...(signal === undefined ? {} : { signal }) },
  );
  if (!response.ok) throw await readApiError(response);
  return ((await response.json()) as { messages: Message[] }).messages;
}
// endregion list-messages
