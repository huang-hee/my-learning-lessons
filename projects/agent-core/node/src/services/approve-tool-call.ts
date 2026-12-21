import type { App } from '../app.ts';
import { now } from '../clock.ts';
import { ApiError, invalidRequest, notFound } from '../http/errors.ts';
import { changeStatus, findRun, getRun, type Run } from '../store/runs.ts';
import { findToolCall, recordDecision, type Decision } from '../store/tool-calls.ts';
import { findTool } from '../tools/registry.ts';
import { requestTicket } from '../tools/request-ticket.ts';

// region 确认工具调用
/** 按规格的顺序检查：是否存在 → 请求格式 → 是否已有决定 → 是否正在等它 → 参数 → 记录决定。 */
export function approveToolCall(
  app: App,
  owner: string,
  runId: string,
  callId: string,
  body: Record<string, unknown>,
): Run {
  const { db, events, activeRuns } = app;
  const run = findRun(db, runId, owner);
  const call = run === undefined ? undefined : findToolCall(db, runId, callId);
  if (run === undefined || call === undefined) throw notFound('工具调用');

  const { decision, replacement } = parseBody(body);
  if (replacement !== undefined && call.name === requestTicket.name) {
    throw invalidRequest(['arguments'], '工单计划的审批不能改写参数');
  }

  // 客户端超时重试会重复提交，同样的决定直接返回成功
  if (call.decision !== null) {
    if (call.decision === decision) return run;
    throw new ApiError(
      409,
      'approval_conflict',
      `这个调用已经是 ${call.decision}，不能改为 ${decision}`,
    );
  }
  if (run.status !== 'waiting_approval' || !activeRuns.isWaitingFor(runId, callId)) {
    throw new ApiError(409, 'run_not_waiting_approval', '任务没有在等待这个工具调用的确认');
  }

  const original = JSON.parse(call.arguments) as Record<string, unknown>;
  const finalArgs = decision === 'approve' && replacement !== undefined ? replacement : original;
  if (replacement !== undefined) {
    const invalid = findTool(call.name)?.validate(replacement) ?? [];
    if (invalid.length > 0) {
      throw new ApiError(422, 'invalid_tool_arguments', `参数不合法：${invalid.join('、')}`, {
        details: { fields: invalid },
      });
    }
  }

  // 记录决定、任务回到 running、写事件，在同一个事务里提交
  events.append(
    runId,
    'tool.approval_resolved',
    { call_id: callId, decision, arguments: finalArgs },
    () => {
      const at = now();
      recordDecision(db, callId, decision, JSON.stringify(finalArgs), at);
      changeStatus(db, runId, 'waiting_approval', 'running', at);
    },
  );
  activeRuns.deliverApproval(runId, callId, { decision, arguments: finalArgs });
  return getRun(db, runId);
}
// endregion 确认工具调用

function parseBody(body: Record<string, unknown>): {
  decision: Decision;
  replacement: Record<string, unknown> | undefined;
} {
  const { decision, arguments: args } = body;
  if (decision !== 'approve' && decision !== 'reject') throw invalidRequest(['decision']);
  if (args === undefined) return { decision, replacement: undefined };
  if (decision === 'reject') throw invalidRequest(['arguments'], '拒绝时不能带 arguments');
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw invalidRequest(['arguments']);
  }
  return { decision, replacement: args as Record<string, unknown> };
}
