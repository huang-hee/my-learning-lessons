// 拆分 HTTP 请求目标。规格 3.1：路径逐字匹配，不做规整。
import type { IncomingMessage } from 'node:http';

/**
 * 按第一个「?」把请求目标拆成路径和查询参数，路径保持原样。
 * 不用 new URL：「//」会让它抛错，「/x/../v1/ws」又会被它改写成 /v1/ws，和前面的代理看到的路径不一致
 */
export function splitTarget(req: IncomingMessage): { path: string; query: URLSearchParams } {
  const target = req.url ?? '';
  const mark = target.indexOf('?');
  if (mark === -1) return { path: target, query: new URLSearchParams() };
  return { path: target.slice(0, mark), query: new URLSearchParams(target.slice(mark + 1)) };
}
