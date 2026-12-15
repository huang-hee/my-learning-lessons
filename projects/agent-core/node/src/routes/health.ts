import { sendJson } from '../http/json.ts';
import type { RequestContext } from '../http/router.ts';

/** GET /healthz：能响应就说明服务已经可以接收请求。 */
export function getHealth({ response }: Pick<RequestContext, 'response'>): void {
  sendJson(response, 200, { status: 'ok' });
}
