import { notFound } from '../http/errors.ts';
import { readJsonObject, sendJson } from '../http/json.ts';
import type { RequestContext } from '../http/router.ts';
import { toRunJson } from '../http/serialize.ts';
import { approveToolCall } from '../services/approve-tool-call.ts';
import { cancelRun } from '../services/cancel-run.ts';
import { createRun } from '../services/create-run.ts';
import { findRun } from '../store/runs.ts';
import { findToolCall } from '../store/tool-calls.ts';

// 路由只负责 HTTP：读参数、调用业务函数、写响应。业务规则都在 services/ 里。

/** POST /v1/runs */
export async function postRun({ app, request, response, owner }: RequestContext): Promise<void> {
  const body = await readJsonObject(request);
  const { run, created } = createRun(app, owner, request, body);
  sendJson(response, created ? 201 : 200, { run: toRunJson(run) });
}

/** GET /v1/runs/:runId */
export function getRunById({ app, response, params, owner }: RequestContext): void {
  const run = findRun(app.db, params.runId ?? '', owner);
  if (run === undefined) throw notFound('任务');
  sendJson(response, 200, { run: toRunJson(run) });
}

/** POST /v1/runs/:runId/cancel */
export function postCancel({ app, response, params, owner }: RequestContext): void {
  const run = cancelRun(app, owner, params.runId ?? '');
  sendJson(response, 200, { run: toRunJson(run) });
}

/** POST /v1/runs/:runId/approvals/:callId */
export async function postApproval({
  app,
  request,
  response,
  params,
  owner,
}: RequestContext): Promise<void> {
  const runId = params.runId ?? '';
  const callId = params.callId ?? '';
  // 先确认任务和工具调用都存在、且属于调用方，再读请求体：
  // 规格要求不存在时一律 404，不管请求体是否合法
  if (findRun(app.db, runId, owner) === undefined) throw notFound('任务');
  if (findToolCall(app.db, runId, callId) === undefined) throw notFound('工具调用');
  const body = await readJsonObject(request);
  const run = approveToolCall(app, owner, runId, callId, body);
  sendJson(response, 200, { run: toRunJson(run) });
}
