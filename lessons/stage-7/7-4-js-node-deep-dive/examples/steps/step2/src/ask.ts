import type { ServerResponse } from 'node:http';
import type { Connection, Deps } from './types.ts';

interface Question {
  requestId: string;
  question: string;
}

// #region ask
export async function ask(deps: Deps, request: Question, response: ServerResponse): Promise<void> {
  const disconnected = new AbortController();
  // 正常答完也会触发 close，那时查询早已结束，取消不起作用
  response.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([disconnected.signal, deps.shutdown]);
  try {
    const answer = await queryUpstream(deps, request, signal);
    deps.log({ ...request, event: '已回答' });
    response.end(answer);
  } catch (error) {
    deps.log({ ...request, event: '回答失败', error: (error as Error).message });
    if (!response.destroyed) response.writeHead(502).end('暂时查不到，请稍后再试');
    return;
  }
  // 不等审计，但它失败时要有人接住
  deps.audit(request).catch((error: unknown) => {
    deps.log({ ...request, event: '审计没写进去', error: (error as Error).message });
  });
}
// #endregion ask

// #region query
async function queryUpstream(deps: Deps, request: Question, signal: AbortSignal): Promise<string> {
  const connection = await deps.connect();
  try {
    signal.throwIfAborted();
    return await connection.query(request.question, signal);
  } finally {
    await closeQuietly(deps, request, connection);
  }
}

/** 关不掉只记日志：结果是什么，由查询决定 */
async function closeQuietly(deps: Deps, request: Question, connection: Connection): Promise<void> {
  try {
    await connection.close();
  } catch (error) {
    deps.log({ ...request, event: '连接没关上', error: (error as Error).message });
  }
}
// #endregion query
