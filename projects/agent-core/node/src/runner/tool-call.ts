import { allowsTool } from '../agent-snapshot.ts';
import { now } from '../clock.ts';
import { newId } from '../ids.ts';
import type { ModelToolCall } from '../llm/accumulator.ts';
import { insertMessage } from '../store/messages.ts';
import { changeStatus, type Run } from '../store/runs.ts';
import {
  insertToolCall,
  recordToolResult,
  setToolCallStatus,
  type ToolCall,
} from '../store/tool-calls.ts';
import { isWellFormed } from '../text.ts';
import { findTool } from '../tools/registry.ts';
import { ToolError, type Tool } from '../tools/types.ts';
import type { ApprovalDecision } from './active-runs.ts';
import type { ExecutorDeps } from './executor.ts';

/** continue：拿到了工具结果（成功或失败），content 交给模型；stop：任务已结束，不再继续。 */
export type ToolCallOutcome = { kind: 'continue'; content: string } | { kind: 'stop' };

type ToolErrorCode =
  | 'invalid_tool_arguments'
  | 'unknown_tool'
  | 'tool_not_allowed'
  | 'tool_rejected'
  | 'tool_timeout'
  | 'tool_error';

// region 处理一个工具调用
/**
 * 一个工具调用的完整流程：登记 → 检查参数和工具 → 需要时等待确认 → 执行 → 记录结果。
 * 除了超时，所有失败都作为工具结果交给模型，由模型决定下一步，任务继续。
 */
export async function processToolCall(
  deps: ExecutorDeps,
  run: Run,
  call: ModelToolCall,
  signal: AbortSignal,
  tool = findTool(call.name),
): Promise<ToolCallOutcome> {
  const { db, events } = deps;
  // call_id 由服务生成：模型给的 id 不保证全局唯一，只在回传给模型时使用
  const callId = newId('call');
  const args = parseArguments(call.arguments);

  const requested = events.append(
    run.id,
    'tool.requested',
    {
      call_id: callId,
      name: call.name,
      arguments: args ?? null,
      ...(args === undefined ? { raw_arguments: call.arguments } : {}),
    },
    () =>
      insertToolCall(db, {
        id: callId,
        runId: run.id,
        name: call.name,
        arguments: call.arguments,
        createdAt: now(),
      }),
  );
  if (requested === undefined) return { kind: 'stop' };

  const fail = (code: ToolErrorCode, message: string) =>
    recordFailure(deps, run, call.name, callId, code, message);

  if (!allowsTool(run.agentSnapshot, call.name)) {
    return fail('tool_not_allowed', `当前 Agent 版本未启用工具 ${call.name}`);
  }
  if (args === undefined) return fail('invalid_tool_arguments', '参数不是合法的 JSON 对象');
  if (tool === undefined) return fail('unknown_tool', `没有名为 ${call.name} 的工具`);
  const invalid = tool.validate(args);
  if (invalid.length > 0)
    return fail('invalid_tool_arguments', `参数不合法：${invalid.join('、')}`);

  if (!tool.needsApproval) return executeTool(deps, run, tool, callId, args, signal);
  const decision = await waitForDecision(deps, run, call.name, callId, args, signal);
  return executeAfterDecision(deps, run, tool, callId, decision, signal);
}
// endregion 处理一个工具调用

/** 工单授权可以从持久化调用继续，保留 call_id 和已经写入的审批事件。 */
export async function resumeToolCall(
  deps: ExecutorDeps,
  run: Run,
  call: ToolCall,
  tool: Tool,
  signal: AbortSignal,
): Promise<ToolCallOutcome> {
  const args = JSON.parse(call.arguments) as Record<string, unknown>;
  const decision =
    call.decision !== null
      ? { decision: call.decision, arguments: args }
      : call.status === 'waiting_approval'
        ? await deps.activeRuns.waitForApproval(run.id, call.id, signal)
        : await waitForDecision(deps, run, call.name, call.id, args, signal);
  return executeAfterDecision(deps, run, tool, call.id, decision, signal);
}

// region 等待确认
/**
 * 写入 tool.approval_required，任务进入 waiting_approval（同一个事务），然后等用户的决定。
 * 任务已经结束时返回 undefined；任务被取消时以取消原因抛出。
 */
async function waitForDecision(
  deps: ExecutorDeps,
  run: Run,
  toolName: string,
  callId: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ApprovalDecision | undefined> {
  const { db, events } = deps;
  const waiting = events.append(
    run.id,
    'tool.approval_required',
    { call_id: callId, name: toolName, arguments: args },
    () => {
      const at = now();
      setToolCallStatus(db, callId, 'waiting_approval', at);
      changeStatus(db, run.id, 'running', 'waiting_approval', at);
    },
  );
  if (waiting === undefined) return undefined;

  // 确认接口已经记录决定、写好 tool.approval_resolved，这里只拿结果
  return deps.activeRuns.waitForApproval(run.id, callId, signal);
}
// endregion 等待确认

// region 执行工具
async function executeAfterDecision(
  deps: ExecutorDeps,
  run: Run,
  tool: Tool,
  callId: string,
  decision: ApprovalDecision | undefined,
  signal: AbortSignal,
): Promise<ToolCallOutcome> {
  if (decision === undefined) return { kind: 'stop' };
  if (decision.decision === 'reject') {
    return recordFailure(deps, run, tool.name, callId, 'tool_rejected', '用户拒绝执行这个工具调用');
  }
  return executeTool(deps, run, tool, callId, decision.arguments, signal);
}

async function executeTool(
  deps: ExecutorDeps,
  run: Run,
  tool: Tool,
  callId: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ToolCallOutcome> {
  const { db, events, config } = deps;
  const timeout = AbortSignal.timeout(config.toolTimeoutMs);
  const toolSignal = AbortSignal.any([signal, timeout]);

  try {
    // 工具应当响应 signal 尽快停下；不响应的工具，到时间也不再等它，按超时或取消处理
    const { result, persist } = await untilAborted(
      tool.execute(args, { owner: run.owner, runId: run.id, signal: toolSignal }),
      toolSignal,
    );
    signal.throwIfAborted();

    const content = JSON.stringify(result);
    const completed = events.append(run.id, 'tool.completed', { call_id: callId, result }, () => {
      const at = now();
      // 工具的写入和它的记录在同一个事务里：任务已经结束时，两者都不会发生
      persist?.(db);
      recordToolResult(db, callId, { status: 'completed', result: content }, at);
      insertToolMessage(deps, run, callId, tool.name, content, at);
    });
    return completed === undefined ? { kind: 'stop' } : { kind: 'continue', content };
  } catch (error) {
    // 先看是不是被取消：取消接口已写好终态，原样抛出让执行器停下
    signal.throwIfAborted();
    if (timeout.aborted) {
      const message = `工具执行超过 ${config.toolTimeoutMs} 毫秒`;
      recordFailure(deps, run, tool.name, callId, 'tool_timeout', message);
      events.finish(run.id, { status: 'failed', error: { code: 'tool_timeout', message } });
      return { kind: 'stop' };
    }
    if (error instanceof ToolError) {
      return recordFailure(deps, run, tool.name, callId, 'tool_error', error.message);
    }
    throw error;
  }
}
// endregion 执行工具

/**
 * 等待 work 完成，但 signal 先触发时立即以中止原因结束等待。
 * 被放弃的 work 仍在后台运行（JavaScript 没法强行停止一个 Promise），它之后的结果会被忽略。
 */
export async function untilAborted<T>(work: T | Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason as Error);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    // 已经中止时 aborted 已是拒绝状态，放在前面让它优先
    return await Promise.race([aborted, work]);
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
  }
}

/** 写入 tool.failed 和对应的 tool 消息，失败信息作为工具结果交给模型。 */
function recordFailure(
  deps: ExecutorDeps,
  run: Run,
  toolName: string,
  callId: string,
  code: ToolErrorCode,
  message: string,
): ToolCallOutcome {
  const error = { code, message };
  const content = JSON.stringify({ error });
  const failed = deps.events.append(run.id, 'tool.failed', { call_id: callId, error }, () => {
    const at = now();
    recordToolResult(deps.db, callId, { status: 'failed', errorCode: code }, at);
    insertToolMessage(deps, run, callId, toolName, content, at);
  });
  return failed === undefined ? { kind: 'stop' } : { kind: 'continue', content };
}

function insertToolMessage(
  deps: ExecutorDeps,
  run: Run,
  callId: string,
  toolName: string,
  content: string,
  createdAt: string,
): void {
  insertMessage(deps.db, {
    id: newId('msg'),
    sessionId: run.sessionId,
    runId: run.id,
    role: 'tool',
    content,
    toolCallId: callId,
    toolName,
    createdAt,
  });
}

/** 参数必须是 JSON 对象；不是合法 JSON、字符串里有落单的代理项，或是数组、数字等其他值时返回 undefined。 */
function parseArguments(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      isWellFormed(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
