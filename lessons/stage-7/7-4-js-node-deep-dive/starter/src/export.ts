import type { ServerResponse } from 'node:http';
import type { Deps } from './types.ts';

/** 把所有行发给客户端，一行一条 */
export async function exportRows(deps: Deps, response: ServerResponse): Promise<void> {
  response.setHeader('content-type', 'text/plain; charset=utf-8');
  const rows = deps.rows()[Symbol.asyncIterator]();
  for (;;) {
    const next = await rows.next();
    if (next.done === true || response.destroyed) break;
    response.write(`${next.value}\n`);
  }
  response.end();
}
