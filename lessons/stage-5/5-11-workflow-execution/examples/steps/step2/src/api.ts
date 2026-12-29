// 页面调用服务端的几个函数。练习里不用改这个文件。
import type { Run, RunEvent } from './shared/contract.ts';
import type { FlowDocument } from './shared/document.ts';

export const FLOW = 'travel-check';
export type Version = { workflow_id: string; version: number; graph: FlowDocument };
export type LogLine = { id: number; text: string };

/** 服务端说明了原因的失败。problems 是图里每一处不对的地方 */
export class ApiError extends Error {
  readonly status: number;
  readonly problems: readonly string[];

  constructor(status: number, message: string, problems: readonly string[] = []) {
    super(message);
    this.status = status;
    this.problems = problems;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
    problems?: string[];
  };
  throw new ApiError(
    response.status,
    body.message ?? `服务端返回了 ${response.status}`,
    body.problems,
  );
}

const flow = `/api/flows/${FLOW}`;

export const fetchLatest = () => request<Version>(`${flow}/versions`);
export const fetchVersion = (version: number) => request<Version>(`${flow}/versions/${version}`);
export const publishVersion = (text: string) =>
  request<Version>(`${flow}/versions`, { method: 'POST', body: text });

export const fetchRuns = () => request<Run[]>(`${flow}/runs`);
export const startRun = (version: number, input: { city: string; amount: number }) =>
  request<Run>(`${flow}/runs`, { method: 'POST', body: JSON.stringify({ version, input }) });

/** 一次运行现在的样子，也叫快照。last_seq 说明它算到了第几个事件 */
export const fetchRun = (id: string) => request<Run>(`/api/runs/${id}`);
export const cancelRun = (id: string) => request<Run>(`/api/runs/${id}/cancel`, { method: 'POST' });
export const retryRun = (id: string) => request<Run>(`/api/runs/${id}/retry`, { method: 'POST' });

// #region listen
type Handlers<T> = {
  onMessage: (message: T) => void;
  onOpen?: () => void;
  /** 断开了。浏览器会自己重连时 again 是 true，已经放弃时是 false */
  onLost?: (again: boolean) => void;
};

/** 接收 after 之后的内容，返回断开用的函数。重连时浏览器会带上最后收到的编号，从那里接着收 */
function listen<T>(path: string, after: number, handlers: Handlers<T>): () => void {
  const source = new EventSource(`${path}?after=${after}`);
  source.onmessage = ({ data }) => handlers.onMessage(JSON.parse(String(data)) as T);
  source.onopen = () => handlers.onOpen?.();
  source.onerror = () => handlers.onLost?.(source.readyState !== EventSource.CLOSED);
  return () => source.close();
}

export const openEvents = (runId: string, after: number, handlers: Handlers<RunEvent>) =>
  listen(`/api/runs/${runId}/events`, after, handlers);

/** 一个步骤的日志。每行的 id 从 1 开始，一直增加 */
export const openLog = (runId: string, nodeId: string, handlers: Handlers<LogLine>) =>
  listen(`/api/runs/${runId}/log/${encodeURIComponent(nodeId)}`, 0, handlers);
// #endregion listen
