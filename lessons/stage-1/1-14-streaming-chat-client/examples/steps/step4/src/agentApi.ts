// 来自 1.10 的参考答案，原样带过来；这一节新加的接口在 sessionApi.ts。
// 调用 Agent 服务的几个接口。接口和错误格式见 projects/agent-core/spec，服务端在 2.19 实现。
// 这个文件是现成的，练习里不用改。
import type { Run, ToolArguments } from './events.ts';

// region api
/** 服务地址和密钥 */
export interface AgentApi {
  /** 服务地址，不带 /v1；空字符串表示和页面同源 */
  baseUrl: string;
  /** 页面同源时由开发服务器补上密钥，浏览器里不放密钥；判题时直接连假服务，才需要它 */
  apiKey?: string;
}

/** 示例页：请求发给开发服务器，由它转发给 Agent 服务并补上密钥 */
export const sameOriginApi: AgentApi = { baseUrl: '' };

/** 服务返回的错误：{ error: { code, message, details } } */
export class AgentApiError extends Error {
  readonly status: number;
  /** 规格里的错误码，如 invalid_tool_arguments、approval_conflict */
  readonly code: string;
  /** 400、422 时 details.fields 列出的出错字段 */
  readonly fields: string[];

  constructor(status: number, code: string, message: string, fields: string[]) {
    super(message);
    this.name = 'AgentApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}
// endregion api

/** 认证请求头；页面同源时不带，由开发服务器补上 */
export function authHeaders(api: AgentApi): Record<string, string> {
  return api.apiKey === undefined ? {} : { Authorization: `Bearer ${api.apiKey}` };
}

export function eventsUrl(api: AgentApi, runId: string): string {
  return `${api.baseUrl}/v1/runs/${encodeURIComponent(runId)}/events`;
}

/** 把错误响应读成 AgentApiError；响应体不是规格的格式时，只带状态码 */
export async function readApiError(response: Response): Promise<AgentApiError> {
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: unknown; message?: unknown; details?: { fields?: unknown } };
  } | null;
  const error = body?.error;
  const fields = Array.isArray(error?.details?.fields)
    ? error.details.fields.filter((field): field is string => typeof field === 'string')
    : [];
  return new AgentApiError(
    response.status,
    typeof error?.code === 'string' ? error.code : 'unknown',
    typeof error?.message === 'string' ? error.message : `服务返回 ${response.status}`,
    fields,
  );
}

async function postJson(api: AgentApi, path: string, body: unknown): Promise<Run> {
  const response = await fetch(`${api.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(api) },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await readApiError(response);
  return ((await response.json()) as { run: Run }).run;
}

// region endpoints
/** 发起任务，返回 201 时的任务快照（queued）。接着已有的对话时传 sessionId */
export function createRun(api: AgentApi, input: string, sessionId?: string): Promise<Run> {
  return postJson(
    api,
    '/v1/runs',
    sessionId === undefined ? { input } : { input, session_id: sessionId },
  );
}

/** 批准时可以带上改过的完整参数；拒绝时不能带参数 */
export type Decision = { decision: 'approve'; arguments?: ToolArguments } | { decision: 'reject' };

/** 确认一个工具调用。成功只表示决定已记录，工具执行的结果要看后面的事件 */
export function decideToolCall(
  api: AgentApi,
  runId: string,
  callId: string,
  decision: Decision,
): Promise<Run> {
  const path = `/v1/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(callId)}`;
  return postJson(api, path, decision);
}

/** 取消任务：服务端停止执行并写入 run.cancelled。已结束的任务调用它也返回 200 */
export function cancelRun(api: AgentApi, runId: string): Promise<Run> {
  return postJson(api, `/v1/runs/${encodeURIComponent(runId)}/cancel`, {});
}
// endregion endpoints
