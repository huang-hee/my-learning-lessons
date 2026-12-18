import { expect } from 'vitest';

export interface StatusAndBody {
  status: number;
  body: unknown;
}

/** 错误响应体里的说明文字；不是规格的错误格式时返回 undefined。 */
function errorMessageOf(body: unknown): string | undefined {
  const message = (body as { error?: { message?: unknown } } | null | undefined)?.error?.message;
  return typeof message === 'string' ? message : undefined;
}

function preview(body: unknown): string {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  if (text === undefined || text === '') return '（响应体为空）';
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

/** 把原始响应体解析成 JSON；不是 JSON 时原样返回文本。 */
export function parseBody(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * 状态码不对时的说明，带上响应体里的 message：学习者据此知道是哪里出了错。
 * 501 是起始代码里还没实现的部分，message 写着属于第几步、要改哪个文件，直接说出来。
 */
export function describeStatus(expected: number, status: number, body: unknown): string {
  const message = errorMessageOf(body);
  if (status === 501) return `这个功能还没实现：${message ?? preview(body)}`;
  return `应返回 ${expected}，实际返回 ${status}：${message ?? preview(body)}`;
}

/** 断言状态码；hint 是这条断言本身要说明的内容。 */
export function expectStatus(response: StatusAndBody, expected: number, hint?: string): void {
  if (response.status === expected) return;
  const detail = describeStatus(expected, response.status, response.body);
  // 还没实现时最要紧的是「做哪一步」，放在最前面
  const text =
    hint === undefined
      ? detail
      : response.status === 501
        ? `${detail}；${hint}`
        : `${hint}；${detail}`;
  expect(response.status, text).toBe(expected);
}

/** 断言响应状态码。可读的响应体从克隆中读取，留给用例继续使用。 */
export async function expectResponseStatus(
  response: Response,
  expected: number,
  hint?: string,
): Promise<void> {
  if (response.status === expected) return;
  // 误返回 200 时，SseReader 已持有响应体的读取器。直接报状态码，以免克隆报错或等事件流结束。
  const body = response.body?.locked
    ? '响应体正在作为事件流读取'
    : parseBody(await response.clone().text());
  expectStatus({ status: response.status, body }, expected, hint);
}

/**
 * 一组并发请求的状态码不符合预期时的说明：在 hint 后面带上第一个不在预期里的响应，
 * 否则只看到一串状态码，不知道错在哪。
 */
export function describeStatuses(
  responses: StatusAndBody[],
  expected: number[],
  hint: string,
): string {
  const unexpected = responses.find((response) => !expected.includes(response.status));
  if (unexpected === undefined) return hint;
  if (unexpected.status === 501) {
    return `${describeStatus(expected[0]!, unexpected.status, unexpected.body)}；${hint}`;
  }
  const message = errorMessageOf(unexpected.body) ?? preview(unexpected.body);
  return `${hint}；其中一个返回 ${unexpected.status}：${message}`;
}
