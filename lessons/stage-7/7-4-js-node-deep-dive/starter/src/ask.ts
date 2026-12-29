import type { ServerResponse } from 'node:http';
import type { Deps } from './types.ts';

/** 正在处理的请求，写日志时用 */
let current = { requestId: '', question: '' };

export async function ask(
  deps: Deps,
  request: { requestId: string; question: string },
  response: ServerResponse,
): Promise<void> {
  current = request;
  try {
    const answer = await queryUpstream(deps, request.question);
    void deps.audit(request);
    deps.log({ ...current, event: '已回答' });
    response.end(answer);
  } catch (error) {
    deps.log({ ...current, event: '回答失败', error: (error as Error).message });
    response.writeHead(502).end('暂时查不到，请稍后再试');
  }
}

async function queryUpstream(deps: Deps, question: string): Promise<string> {
  const controller = new AbortController();
  deps.shutdown.addEventListener('abort', () => controller.abort());
  const connection = await deps.connect();
  try {
    return await connection.query(question, controller.signal);
  } finally {
    await connection.close();
  }
}
