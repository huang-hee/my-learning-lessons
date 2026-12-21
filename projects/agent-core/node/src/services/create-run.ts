import type { IncomingMessage } from 'node:http';
import type { Stage12AgentSnapshot } from '../../../../../packages/contracts/src/agent-project.ts';
import { parseAgentSnapshot } from '../agent-snapshot.ts';
import type { App } from '../app.ts';
import { now } from '../clock.ts';
import { transaction } from '../db/database.ts';
import { ApiError, invalidRequest, notFound } from '../http/errors.ts';
import { newId } from '../ids.ts';
import { insertMessage } from '../store/messages.ts';
import { getRun, hasUnfinishedRun, insertRun, type Run } from '../store/runs.ts';
import { findSession, insertSession } from '../store/sessions.ts';
import { characterCount } from '../text.ts';
import { TASK_TICKET_MARKER, taskTicketPlanOf } from '../tools/request-ticket.ts';
import { findIdempotentReplay, readIdempotencyKey, requestHashOf } from './idempotency.ts';

const MAX_INPUT_LENGTH = 8000;
const KNOWLEDGE_NOTE_MARKER = '[[scenario:knowledge-note]]';

export interface CreateRunResult {
  run: Run;
  /** false 表示幂等重放，返回的是已有的任务。 */
  created: boolean;
}

// region 发起任务
/**
 * 按规格的顺序检查：请求格式 → 幂等键 → 会话归属 → 会话是否空闲，全部通过才创建。
 * 后三项检查和写入放在同一个写事务里：先检查、后插入之间要是有空隙，
 * 两个并发请求可能都通过「会话空闲」检查，或者同一个幂等键都判断为「没用过」、第二个插入时撞上唯一索引。
 * 这个实现里两步之间没有 await，空隙其实不存在；换成异步驱动或多线程语言，就必须靠事务保证。
 */
export function createRun(
  app: App,
  owner: string,
  request: IncomingMessage,
  body: Record<string, unknown>,
): CreateRunResult {
  const { db } = app;
  const idempotencyKey = readIdempotencyKey(request);
  const { input, sessionId, agentSnapshot } = parseBody(body);
  const requestHash = requestHashOf(input, sessionId, agentSnapshot);

  const result = transaction(db, (): CreateRunResult => {
    const replay = findIdempotentReplay(db, owner, idempotencyKey, requestHash);
    if (replay !== undefined) return { run: replay, created: false };

    if (sessionId !== null && findSession(db, sessionId, owner) === undefined) {
      throw notFound('会话');
    }
    if (sessionId !== null && hasUnfinishedRun(db, sessionId)) {
      throw new ApiError(409, 'session_busy', '这个会话还有未结束的任务');
    }

    const runId = newId('run');
    const createdAt = now();
    const session = sessionId ?? newId('ses');
    if (sessionId === null) insertSession(db, { id: session, owner, createdAt });
    insertRun(db, {
      id: runId,
      owner,
      sessionId: session,
      input,
      agentSnapshot,
      idempotencyKey: idempotencyKey ?? null,
      requestHash,
      createdAt,
    });
    insertMessage(db, {
      id: newId('msg'),
      sessionId: session,
      runId,
      role: 'user',
      content: input,
      createdAt,
    });
    // 响应是创建那一刻的快照（queued）
    return { run: getRun(db, runId), created: true };
  });

  // 提交之后才交给执行器；执行器会等这个请求处理完才开始
  if (result.created) app.executor.start(result.run.id);
  return result;
}
// endregion 发起任务

function parseBody(body: Record<string, unknown>): {
  input: string;
  sessionId: string | null;
  agentSnapshot: Stage12AgentSnapshot | null;
} {
  if (Object.hasOwn(body, 'agent_snapshot')) throw invalidRequest(['agent_snapshot']);
  const versioned = Object.hasOwn(body, 'project_run');
  const submission = versioned ? readProjectRun(body) : body;
  const { input } = submission;
  const { session_id: sessionId } = body;
  const agentSnapshot = versioned ? parseAgentSnapshot(submission.agent_snapshot) : null;
  const invalid: string[] = [];
  if (
    typeof input !== 'string' ||
    characterCount(input) < 1 ||
    characterCount(input) > MAX_INPUT_LENGTH ||
    (input.includes(TASK_TICKET_MARKER) && (versioned || taskTicketPlanOf(input) === undefined)) ||
    (versioned && input.includes(KNOWLEDGE_NOTE_MARKER))
  ) {
    invalid.push(versioned ? 'project_run.input' : 'input');
  }
  if (sessionId !== undefined && sessionId !== null && typeof sessionId !== 'string') {
    invalid.push('session_id');
  }
  if (agentSnapshot === undefined) invalid.push('project_run.agent_snapshot');
  if (invalid.length > 0) throw invalidRequest(invalid);
  return {
    input: input as string,
    sessionId: (sessionId as string | null | undefined) ?? null,
    agentSnapshot: agentSnapshot ?? null,
  };
}

function readProjectRun(body: Record<string, unknown>): Record<string, unknown> {
  // 旧版 Core 只读顶层 input。版本化请求始终省略它，旧版收到时会在创建任务前拒绝。
  if (Object.hasOwn(body, 'input')) throw invalidRequest(['input']);
  if (Object.keys(body).some((field) => field !== 'project_run' && field !== 'session_id')) {
    throw invalidRequest(['body']);
  }
  const { project_run: run } = body;
  if (
    typeof run !== 'object' ||
    run === null ||
    Array.isArray(run) ||
    Object.keys(run).some((field) => field !== 'input' && field !== 'agent_snapshot')
  ) {
    throw invalidRequest(['project_run']);
  }
  return run as Record<string, unknown>;
}
