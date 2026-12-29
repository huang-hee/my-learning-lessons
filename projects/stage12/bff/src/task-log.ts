import type { AgentError } from './agent.ts';
import type { BffError } from './errors.ts';
import type { TaskRecord } from './task-store.ts';

/** 同一个任务因为同样的原因一直失败时，两行日志之间至少隔这么久。 */
const failureLogIntervalMs = 30_000;

/** 字段名和 Go 执行器的日志相同，拿同一个编号可以在两边一起查。 */
function write(
  level: 'INFO' | 'WARN' | 'ERROR',
  msg: string,
  record: TaskRecord | undefined,
  extra: Record<string, unknown> = {},
): void {
  const task = record?.task;
  const execution = task?.executions.at(-1);
  console.error(
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      msg,
      runId: task?.runId,
      jobId: task?.jobId ?? undefined,
      executionId: execution?.executionId,
      traceId: record?.traceId,
      attempt: execution?.attempts.at(-1)?.attempt,
      ...extra,
    }),
  );
}

export function createTaskLog() {
  /**
   * 任务编号 → 错误码加原因 → 上一行日志的时间，不同的失败各自计时。
   * 只看错误码不够：Agent Core 和 Go 连不上时错误码相同，后一个会被前一个盖住。
   */
  const reported = new Map<string, Map<string, number>>();

  /** 同一个任务因为同样的原因失败，间隔内只有第一次返回 true。 */
  function isNew(id: string, failure: string): boolean {
    const now = Date.now();
    for (const [task, times] of reported) {
      for (const [known, at] of times) {
        if (now - at >= failureLogIntervalMs) times.delete(known);
      }
      if (times.size === 0) reported.delete(task);
    }
    const times = reported.get(id) ?? new Map<string, number>();
    if (times.has(failure)) return false;
    reported.set(id, times.set(failure, now));
    return true;
  }

  return {
    dispatched(record: TaskRecord): void {
      write('INFO', '工单已派发', record);
    },
    failed(record: TaskRecord, { code, message, retryable }: AgentError | BffError): void {
      if (!isNew(record.id, `${code} ${message}`)) return;
      write('WARN', retryable ? '工单任务续办失败，稍后重试' : '工单任务续办失败', record, {
        code,
        reason: message,
        misses: record.misses,
      });
    },
    /** 程序自己的错误，不是上游返回的。连任务记录都读不出来时没有 record，只有编号。 */
    crashed(taskId: string, record: TaskRecord | undefined, error: unknown): void {
      const reason = String(error);
      if (!isNew(taskId, reason)) return;
      write('ERROR', '工单任务续办出错', record, {
        taskId,
        reason,
        stack: error instanceof Error ? error.stack : undefined,
      });
    },
    recovered(record: TaskRecord): void {
      reported.delete(record.id);
      write('INFO', '工单任务续办恢复', record, { misses: record.misses });
    },
  };
}
