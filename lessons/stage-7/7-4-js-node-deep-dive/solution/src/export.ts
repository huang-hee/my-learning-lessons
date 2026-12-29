import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { Deps } from './types.ts';

// #region export
/** 把所有行发给客户端，一行一条。客户端读得慢就等它，断开了就让 rows 结束 */
export async function exportRows(deps: Deps, response: ServerResponse): Promise<void> {
  response.setHeader('content-type', 'text/plain; charset=utf-8');
  try {
    await pipeline(
      deps.rows(),
      async function* toBytes(rows: AsyncIterable<string>) {
        // 转成 Buffer：直接写中文字符串，可能等不到 drain
        for await (const row of rows) yield Buffer.from(`${row}\n`);
      },
      response,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
  }
}
// #endregion export
