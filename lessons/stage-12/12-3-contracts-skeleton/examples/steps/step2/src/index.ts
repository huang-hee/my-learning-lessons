export type ErrorEnvelope = {
  error: string;
  message: string;
  requestId: string;
  retryable: boolean;
};
export type EventEnvelope<T> = {
  version: 1;
  type: string;
  seq: number;
  runId: string;
  requestId: string;
  data: T;
};
export type CreateRunRequest = { prompt: string; idempotencyKey: string; tenantId: string };
export function createRunKey(input: CreateRunRequest): string {
  return `${input.tenantId}:${input.idempotencyKey}`;
}
export function makeEvent<T>(
  runId: string,
  requestId: string,
  type: string,
  seq: number,
  data: T,
): EventEnvelope<T> {
  if (seq < 1) throw new Error('事件序号必须从 1 开始');
  return { version: 1, type, seq, runId, requestId, data };
}
export function makeError(
  error: string,
  message: string,
  requestId: string,
  retryable = false,
): ErrorEnvelope {
  return { error, message, requestId, retryable };
}
