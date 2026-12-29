import type {
  Stage12EventEnvelope,
  Stage12RequestContext,
  Stage12Task,
  Stage12TaskCreateRequest,
  Stage12TaskEvent,
  Stage12TaskStatus,
} from '@mll/contracts';
import { AgentError, type AgentClient } from './agent.ts';
import { BffError, notFound } from './errors.ts';
import { hasFields, isId } from './request.ts';
import { conflict, matchesPlan, serializePlan, taskUnavailable } from './task-protocol.ts';
import { createTaskLog } from './task-log.ts';
import type { RunnerApi, RunnerJob } from './task-runner.ts';
import type { TaskRecord, TaskStore } from './task-store.ts';

const reconcileIntervalMs = 200;
const reconcileConcurrency = 8;
const maxBackoffMs = 8000;
/** Go 清理任务后，防重记录的保留期与此相同（quota.go 的 evictedRunTTL）。再晚的重放可能多建一张工单。 */
const maxDispatchAgeMs = 7 * 24 * 60 * 60 * 1000;
const cancellable = new Set<Stage12TaskStatus>([
  'planning',
  'waiting_approval',
  'queued',
  'running',
  'retry_wait',
]);

function taskOf(record: TaskRecord): Stage12Task {
  if (!record.task) throw new Error('工单计划缺少 Agent 运行');
  return record.task;
}

function addEvent(
  record: TaskRecord,
  status: Stage12TaskStatus,
  message: string,
  occurredAt = new Date().toISOString(),
): void {
  const task = taskOf(record);
  task.status = status;
  task.updatedAt = occurredAt;
  task.message = message;
  record.prefix.push({
    seq: record.prefix.length + 1,
    occurredAt,
    status,
    message,
    runId: task.runId,
    traceId: task.traceId,
    jobId: null,
    executionId: null,
    attempt: null,
  });
}

function jobRef(record: TaskRecord) {
  const { requestId, runId, workspaceId, traceId } = taskOf(record);
  return { context: { ...record.context, requestId }, runId, workspaceId, traceId };
}

function acceptJob(record: TaskRecord, job: RunnerJob): void {
  const task = taskOf(record);
  if (
    (task.jobId !== null && task.jobId !== job.jobId) ||
    job.events.length < record.events.length
  ) {
    throw new BffError(502, 'upstream_unavailable', '工单执行服务返回了不一致的历史', true);
  }
  task.jobId = job.jobId;
  task.ticketId = job.ticketId;
  task.status = job.status;
  task.updatedAt = job.updatedAt;
  task.executions = job.executions;
  task.message = job.message;
  // 一旦派发，Agent 前缀固定。Go 每个执行的序号连续接在此前的历史上。
  const offset = record.prefix.length;
  const newest = job.events.slice(record.events.length);
  record.events = record.events.concat(
    newest.map((event): Stage12TaskEvent => ({ ...event, seq: offset + event.seq })),
  );
}

/** 执行服务只保留有限的历史。记录已被清理时读不到结果，也不能再派发一次。 */
function loseJob(record: TaskRecord): void {
  const task = taskOf(record);
  const occurredAt = new Date().toISOString();
  task.status = 'failed';
  task.updatedAt = occurredAt;
  task.message = '执行服务已清理这项任务的记录，无法读到结果';
  record.command = null;
  record.events.push({
    seq: record.prefix.length + record.events.length + 1,
    occurredAt,
    status: 'failed',
    message: task.message,
    runId: task.runId,
    traceId: task.traceId,
    jobId: task.jobId,
    executionId: task.executions.at(-1)?.executionId ?? null,
    attempt: null,
  });
}

/** 超过重放期限的派发只查询，不再创建。 */
async function readExpiredDispatch(
  ref: ReturnType<typeof jobRef>,
  api: RunnerApi,
): Promise<RunnerJob> {
  try {
    return await api.get(ref);
  } catch (error) {
    if (!isMissing(error)) throw error;
    throw conflict('派发超过 7 天仍未确认结果，执行服务已没有这项任务，请核对工单后再新建计划');
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof BffError && error.status === 404;
}

function syncAgentEvent(record: TaskRecord, event: Stage12EventEnvelope): void {
  if (
    event.eventType === 'run.completed' ||
    event.eventType === 'run.failed' ||
    event.eventType === 'run.cancelled'
  ) {
    if (record.authorized || taskOf(record).status === 'rejected') return;
    const cancelled = event.eventType === 'run.cancelled';
    addEvent(
      record,
      cancelled ? 'cancelled' : 'failed',
      cancelled ? '工单计划已取消' : 'Agent 未完成工单授权',
      event.occurredAt,
    );
    return;
  }

  const { data } = event;
  if (event.eventType === 'tool.approval_required') {
    if (
      !hasFields(data, 'call_id', 'name', 'arguments') ||
      !isId(data.call_id) ||
      data.name !== 'request_ticket' ||
      !matchesPlan(data.arguments, record.submission) ||
      record.callId !== null
    ) {
      addEvent(record, 'failed', 'Agent 返回的工具与工单计划不一致', event.occurredAt);
      return;
    }
    record.callId = data.call_id;
    addEvent(record, 'waiting_approval', '工单计划等待人工审批', event.occurredAt);
  }
  if (event.eventType === 'tool.approval_resolved') {
    if (
      !hasFields(data, 'call_id', 'decision', 'arguments') ||
      record.callId === null ||
      data.call_id !== record.callId ||
      record.decision === null ||
      data.decision !== record.decision ||
      !matchesPlan(data.arguments, record.submission)
    ) {
      addEvent(record, 'failed', 'Agent 返回的审批决定或计划不一致', event.occurredAt);
      return;
    }
    record.decisionRecorded = true;
    if (data.decision === 'reject') {
      addEvent(record, 'rejected', '工单计划已拒绝', event.occurredAt);
    } else {
      addEvent(record, 'planning', '工单计划已批准，等待授权确认', event.occurredAt);
    }
  }
  if (event.eventType === 'tool.completed') {
    if (
      !hasFields(data, 'call_id', 'result') ||
      record.callId === null ||
      data.call_id !== record.callId ||
      record.decision !== 'approve' ||
      !record.decisionRecorded ||
      !hasFields(data.result, 'approved') ||
      data.result.approved !== true
    ) {
      addEvent(record, 'failed', 'Agent 未确认工单授权', event.occurredAt);
      return;
    }
    record.authorized = true;
    taskOf(record).message = '授权已确认，等待派发工单';
  }
}

function agentPending(record: TaskRecord): boolean {
  const { status } = taskOf(record);
  return !record.authorized && (status === 'planning' || status === 'waiting_approval');
}

export function createTasks(store: TaskStore, agent: AgentClient, runner: RunnerApi | undefined) {
  const locks = new Map<string, Promise<void>>();
  const log = createTaskLog();
  let timer: ReturnType<typeof setInterval> | undefined;
  let closing = false;
  let cursor = 0;

  function locked<T>(id: string, operation: (record: TaskRecord) => Promise<T>): Promise<T> {
    if (closing) return Promise.reject(taskUnavailable());
    const previous = locks.get(id) ?? Promise.resolve();
    const work = previous.then(() => {
      const record = store.get(id);
      if (!record) throw notFound();
      return operation(record);
    });
    const settled = work.then(
      () => undefined,
      () => undefined,
    );
    locks.set(id, settled);
    return work.finally(() => {
      if (locks.get(id) === settled) locks.delete(id);
    });
  }

  async function ensureRun(record: TaskRecord): Promise<boolean> {
    if (record.task) return false;

    let run;
    try {
      run = await agent.createRun({
        input: serializePlan(record.submission),
        idempotencyKey: `stage12-task:${record.id}`,
        context: record.context,
      });
    } catch (error) {
      if (error instanceof AgentError && error.status < 500 && !error.retryable) {
        store.discardPending(record);
      }
      throw error;
    }
    if (!isId(run.id)) {
      throw new BffError(502, 'upstream_unavailable', 'Agent 返回了无效的运行 ID', true);
    }
    record.task = {
      ...record.submission,
      runId: run.id,
      traceId: record.traceId,
      requestId: record.context.requestId,
      createdAt: run.createdAt,
      updatedAt: run.createdAt,
      status: 'planning',
      jobId: null,
      ticketId: null,
      executions: [],
      message: '',
    };
    addEvent(record, 'planning', 'Agent 正在生成工单计划', run.createdAt);
    store.save(record);
    return run.created;
  }

  async function readAgent(record: TaskRecord): Promise<void> {
    while (agentPending(record)) {
      const events = await agent.readEvents(
        taskOf(record).runId,
        record.agentAfter,
        record.context,
      );
      if (events.length === 0) return;
      for (const event of events) {
        syncAgentEvent(record, event);
        record.agentAfter = event.seq;
        if (!agentPending(record)) break;
      }
      store.save(record);
    }
  }

  async function advanceAgent(record: TaskRecord): Promise<void> {
    await readAgent(record);
    if (
      agentPending(record) &&
      record.callId !== null &&
      record.decision !== null &&
      !record.decisionRecorded
    ) {
      try {
        await agent.decideApproval(taskOf(record).runId, record.callId, record.decision);
      } catch (error) {
        // 重启或响应丢失时用 Agent 的持久事件确认原决定。
        if (!(error instanceof AgentError) || error.status !== 409) throw error;
        await readAgent(record);
        if (agentPending(record) && !record.decisionRecorded) throw error;
        return;
      }
      await readAgent(record);
    }
  }

  async function reconcile(record: TaskRecord, api: RunnerApi): Promise<void> {
    try {
      await advance(record, api);
    } catch (error) {
      if ((error instanceof AgentError || error instanceof BffError) && error.retryable) {
        record.misses += 1;
        record.nextCheckAt =
          Date.now() + Math.min(maxBackoffMs, 250 * 2 ** Math.min(5, record.misses - 1));
        if (record.authorized && record.task?.jobId === null && record.command === null) {
          record.task.message =
            error.status === 429 ? `${error.message}，等待派发` : '工单执行服务暂不可用，等待派发';
        }
        store.save(record);
      }
      if (error instanceof AgentError || error instanceof BffError) log.failed(record, error);
      throw error;
    }
    if (record.misses > 0) {
      log.recovered(record);
      record.misses = 0;
      record.nextCheckAt = 0;
      store.save(record);
    }
  }

  async function advance(record: TaskRecord, api: RunnerApi): Promise<void> {
    await ensureRun(record);
    const { runId } = taskOf(record);
    if (!record.dispatchStarted && record.command?.kind === 'cancel') {
      await agent.cancelRun(runId);
      addEvent(record, 'cancelled', '工单计划已取消');
      record.command = null;
      store.save(record);
      return;
    }

    if (!record.authorized) await advanceAgent(record);
    if (!record.authorized) return;

    const ref = jobRef(record);
    if (taskOf(record).jobId === null && record.command?.kind !== 'cancel') {
      const alreadyDispatched = record.dispatchStarted;
      record.dispatchStarted = true;
      record.dispatchedAt ??= Date.now();
      store.save(record);
      // 同一 runId 重放派发。即使首次响应丢失，也会取回同一 Go Job。
      let created;
      try {
        created =
          Date.now() - record.dispatchedAt < maxDispatchAgeMs
            ? await api.create(ref, record.submission)
            : await readExpiredDispatch(ref, api);
      } catch (error) {
        if (error instanceof BffError && error.status < 500) {
          // 已明确拒收的首次请求允许直接取消计划。此前若有不确定结果，先确认原 Job。
          if (!alreadyDispatched) {
            record.dispatchStarted = false;
            delete record.dispatchedAt;
          }
          if (!error.retryable) {
            addEvent(record, 'failed', error.message);
            record.command = null;
          }
          store.save(record);
        }
        throw error;
      }
      acceptJob(record, created);
      store.save(record);
      log.dispatched(record);
    }

    const { command } = record;
    if (!command) {
      const { status } = taskOf(record);
      if (status === 'queued' || status === 'running' || status === 'retry_wait') {
        try {
          acceptJob(record, await api.get(ref));
        } catch (error) {
          if (!isMissing(error)) throw error;
          loseJob(record);
        }
        store.save(record);
      }
      return;
    }

    const cancelDispatch = command.kind === 'cancel' && taskOf(record).jobId === null;
    let updated;
    try {
      updated =
        command.kind === 'retry'
          ? await api.retry(ref, command.executionId, command.key)
          : cancelDispatch
            ? await api.cancelDispatch(ref)
            : await api.cancel(ref);
    } catch (error) {
      if (error instanceof BffError && error.status < 500 && !error.retryable) {
        if (error.status === 409) acceptJob(record, await api.get(ref));
        if (!cancelDispatch || error.status === 409) {
          record.command = null;
          store.save(record);
        }
        if (command.kind === 'retry' && isMissing(error)) {
          throw conflict('执行服务已清理这项任务的记录，请新建工单计划');
        }
      }
      throw error;
    }
    if (updated === null) addEvent(record, 'cancelled', '工单计划已取消');
    else acceptJob(record, updated);
    if (command.kind === 'retry') {
      record.retries.push({ key: command.key, executionId: command.executionId });
    }
    record.command = null;
    store.save(record);
  }

  function tick(): void {
    if (!runner || closing) return;
    const pending = store.pending();
    if (pending.length === 0) return;
    cursor %= pending.length;
    const count = Math.min(pending.length, reconcileConcurrency - locks.size);
    for (let index = 0; index < count; index++) {
      const id = pending[cursor];
      cursor = (cursor + 1) % pending.length;
      if (!id || locks.has(id)) continue;
      let current: TaskRecord | undefined;
      void locked(id, async (record) => {
        current = record;
        if (record.nextCheckAt <= Date.now()) await reconcile(record, runner);
      }).catch((error: unknown) => {
        // 网络失败与幂等冲突留待下一轮回读，日志在 reconcile 里记过。
        if (!(error instanceof AgentError) && !(error instanceof BffError)) {
          log.crashed(id, current, error);
        }
      });
    }
  }

  function mutate(
    context: Stage12RequestContext,
    runId: string,
    change: (record: TaskRecord, task: Stage12Task) => boolean,
    decision = false,
  ): Promise<Stage12Task> {
    const existing = store.find(context, runId);
    if (!existing) throw notFound();
    if (!runner) throw taskUnavailable();
    return locked(existing.id, async (record) => {
      const task = taskOf(record);
      if (change(record, task)) {
        store.save(record);
        try {
          await reconcile(record, runner);
        } catch (error) {
          // 决定已获 Agent 确认时，派发可在后台续办，审批接口返回当前状态。
          if (!decision || !record.decisionRecorded || !(error instanceof BffError)) throw error;
        }
      }
      return task;
    });
  }

  return {
    start(): void {
      if (runner && !closing && timer === undefined) {
        timer = setInterval(tick, reconcileIntervalMs).unref();
        tick();
      }
    },
    async close(): Promise<void> {
      closing = true;
      clearInterval(timer);
      await Promise.all(locks.values());
    },
    list(workspaceId: string): Stage12Task[] {
      return store.list(workspaceId).map(taskOf);
    },
    get(context: Stage12RequestContext, runId: string): TaskRecord {
      const record = store.find(context, runId);
      if (!record) throw notFound();
      return record;
    },
    create(submission: Stage12TaskCreateRequest, context: Stage12RequestContext, key: string) {
      if (!runner) throw taskUnavailable();
      const { record, created } = store.reserve(submission, context, key);
      return locked(record.id, async (current) => {
        const agentCreated = await ensureRun(current);
        return { task: taskOf(current), status: created && agentCreated ? 201 : 200 };
      });
    },
    decision(context: Stage12RequestContext, runId: string, decision: 'approve' | 'reject') {
      return mutate(
        context,
        runId,
        (record, task) => {
          if (record.decision === decision) {
            return agentPending(record) && !record.decisionRecorded && record.command === null;
          }
          if (
            record.decision !== null ||
            record.command !== null ||
            task.status !== 'waiting_approval' ||
            record.callId === null
          ) {
            throw conflict('工单计划当前无法接受这个审批决定');
          }
          record.decision = decision;
          task.status = 'planning';
          task.message = '审批决定已提交，等待 Agent 确认';
          return true;
        },
        true,
      );
    },
    cancel(context: Stage12RequestContext, runId: string) {
      return mutate(context, runId, (record, task) => {
        if (task.status === 'cancelled') return false;
        if (!cancellable.has(task.status) || record.command?.kind === 'retry') {
          throw conflict('当前任务状态无法取消');
        }
        record.command = { kind: 'cancel' };
        return true;
      });
    },
    retry(context: Stage12RequestContext, runId: string, executionId: string, key: string) {
      return mutate(context, runId, (record, task) => {
        const existing = record.retries.find((attempt) => attempt.key === key);
        const pending = record.command?.kind === 'retry' ? record.command : null;
        const replay = existing ?? (pending?.key === key ? pending : null);
        if (replay && replay.executionId !== executionId) {
          throw new BffError(409, 'idempotency_conflict', '幂等键已用于另一轮执行');
        }
        if (existing) return false;
        if (replay) return true;
        if (
          task.status !== 'dead_letter' ||
          task.executions.at(-1)?.executionId !== executionId ||
          record.command !== null
        ) {
          throw conflict('只有当前已进入死信的执行可以重新执行');
        }
        record.command = { kind: 'retry', executionId, key };
        return true;
      });
    },
  };
}

export type Tasks = ReturnType<typeof createTasks>;
