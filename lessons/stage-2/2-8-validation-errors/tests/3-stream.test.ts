/* eslint-disable @typescript-eslint/require-await -- 判题的模型是异步生成器，不需要等待 */
import { test } from 'vitest';
import { buildJudgeApp, call, type Model } from './harness.ts';
import { check } from './support.ts';

function parseEvents(text: string): { event: string; data: string }[] {
  return text
    .split('\n\n')
    .filter((block) => block.trim() !== '')
    .map((block) => {
      const lines = block.split('\n');
      return {
        event: lines.find((line) => line.startsWith('event: '))?.slice(7) ?? 'message',
        data: lines
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6))
          .join('\n'),
      };
    });
}

test('模型在第一片之前出错返回统一格式的错误响应；回复流开始后出错，发一条统一格式的 error 事件再结束，不含原文', async () => {
  const failing: Model = async function* () {
    yield '一';
    yield '二';
    throw new Error('模型服务返回了 upstream-secret-token');
  };
  const { app, logs } = await buildJudgeApp({ model: failing });
  const created = await call(app, 'POST', '/api/sessions', { payload: { title: '会话' } });
  const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
  const reply = await call(app, 'POST', `/api/sessions/${id}/reply`);
  const events = parseEvents(reply.text);
  const names = events.map((event) => event.event).join('、');
  check(
    reply.status === 200 && names === 'delta、delta、error',
    '流已经开始（状态码 200 已经发出）后出错，应当在两条 delta 之后发一条 error 事件结束',
    '200，事件依次是 delta、delta、error',
    `${reply.status}，事件：${names || reply.text}`,
  );
  const data = events.at(-1)?.data ?? '';
  const body = parseBody(data);
  check(
    body?.error?.code === 'internal_error' &&
      typeof body.error.message === 'string' &&
      Object.keys(body).length === 1,
    'error 事件的 data 应当和错误响应体同一个格式',
    '{"error":{"code":"internal_error","message":"…"}}',
    data,
  );
  check(
    !reply.text.includes('upstream-secret-token'),
    'error 事件把错误原文发给了客户端',
    '不含原文',
    data,
  );
  check(
    logs.some((line) => line.includes('upstream-secret-token') && line.includes('"level":50')),
    '流里的错误没有记进日志：响应头发出后错误处理函数接不到它，要自己记',
    '一条 error 级别、带原文的日志',
    '没有',
  );

  // 模型一片都没给就出错（连不上模型服务、被限流）：响应头还没发，应当是普通的错误响应
  const early: Model = () => ({
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.reject(new Error('连不上模型服务 upstream-secret-host:443')),
    }),
  });
  const second = await buildJudgeApp({ model: early });
  const made = await call(second.app, 'POST', '/api/sessions', { payload: { title: '会话' } });
  const sessionId = (made.body as { session?: { id?: string } } | null)?.session?.id ?? '';
  const failed = await call(second.app, 'POST', `/api/sessions/${sessionId}/reply`);
  const code = (failed.body as { error?: { code?: unknown } } | null)?.error?.code;
  check(
    failed.status === 500 && code === 'internal_error' && !failed.text.includes('upstream-secret'),
    '模型还没给出第一片就出错了，这时响应头还没发，应当回普通的错误响应，状态码才对得上（限流就是 429）。' +
      '拿到第一片再调用 reply.send 发出响应头，在这之前出错交给错误处理函数',
    '500 {"error":{"code":"internal_error","message":"…"}}',
    `${failed.status} ${failed.text.slice(0, 200)}`,
  );
});

function parseBody(data: string): { error?: { code?: unknown; message?: unknown } } | null {
  try {
    return JSON.parse(data) as { error?: { code?: unknown; message?: unknown } };
  } catch {
    return null;
  }
}
