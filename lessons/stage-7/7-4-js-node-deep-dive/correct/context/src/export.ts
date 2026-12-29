import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import type { Deps } from './types.ts';

export async function exportRows(deps: Deps, response: ServerResponse): Promise<void> {
  const gone = new AbortController();
  response.once('close', () => gone.abort());
  try {
    // for await 提前离开时会调用 rows 的 return，游标跟着关闭
    for await (const row of deps.rows()) {
      if (gone.signal.aborted) return;
      if (!response.write(Buffer.from(`${row}\n`))) {
        await once(response, 'drain', { signal: gone.signal });
      }
    }
    response.end();
  } catch (error) {
    if (!gone.signal.aborted) throw error;
  }
}
