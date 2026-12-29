import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerResponse } from 'node:http';
import type { Deps, LogEntry } from './types.ts';

interface Question {
  requestId: string;
  question: string;
}

const current = new AsyncLocalStorage<Question>();

export function ask(deps: Deps, request: Question, response: ServerResponse): Promise<void> {
  const log = (entry: Pick<LogEntry, 'event' | 'error'>) =>
    deps.log({ ...current.getStore()!, ...entry });
  return current.run(request, async () => {
    const controller = new AbortController();
    const stop = () => controller.abort(new Error('不需要了'));
    response.on('close', stop);
    deps.shutdown.addEventListener('abort', stop);
    try {
      response.end(await answer(deps, request.question, controller.signal, log));
      log({ event: '已回答' });
    } catch (error) {
      log({ event: '回答失败', error: String(error) });
      response.statusCode = 502;
      response.end('上游出错了');
    } finally {
      deps.shutdown.removeEventListener('abort', stop);
    }
    try {
      await deps.audit(request);
    } catch (error) {
      log({ event: '审计失败', error: String(error) });
    }
  });
}

async function answer(
  deps: Deps,
  question: string,
  signal: AbortSignal,
  log: (entry: Pick<LogEntry, 'event' | 'error'>) => void,
): Promise<string> {
  const connection = await deps.connect();
  const [queried] = await Promise.allSettled([connection.query(question, signal)]);
  const [closed] = await Promise.allSettled([connection.close()]);
  if (closed.status === 'rejected') log({ event: '归还连接失败', error: String(closed.reason) });
  if (queried.status === 'rejected') throw queried.reason;
  return queried.value;
}
