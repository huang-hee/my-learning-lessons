import type { Decision } from '../store/tool-calls.ts';

export interface ApprovalDecision {
  decision: Decision;
  arguments: Record<string, unknown>;
}

interface PendingApproval {
  callId: string;
  resolve: (decision: ApprovalDecision) => void;
}

interface ActiveRun {
  controller: AbortController;
  pendingApproval: PendingApproval | undefined;
}

// region 正在执行的任务
/**
 * 记录本进程里正在执行的任务：用 AbortController 通知取消，用 Promise 等待用户确认。
 * 这些只存在内存里；进程重启后，启动时会把没结束的任务统一标记为 server_restarted。
 */
export class ActiveRuns {
  private readonly runs = new Map<string, ActiveRun>();

  /** 开始执行时登记，返回的信号在取消时触发。 */
  start(runId: string): AbortSignal {
    const controller = new AbortController();
    this.runs.set(runId, { controller, pendingApproval: undefined });
    return controller.signal;
  }

  finish(runId: string): void {
    this.runs.delete(runId);
  }

  abort(runId: string): void {
    this.runs.get(runId)?.controller.abort();
  }

  abortAll(): void {
    for (const run of this.runs.values()) run.controller.abort();
  }

  /** 等待用户对某个工具调用的决定；任务被取消时以取消原因结束等待。 */
  waitForApproval(runId: string, callId: string, signal: AbortSignal): Promise<ApprovalDecision> {
    const run = this.runs.get(runId);
    if (run === undefined) return Promise.reject(new Error(`任务没有在执行：${runId}`));

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        run.pendingApproval = undefined;
        reject(signal.reason as Error);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      run.pendingApproval = {
        callId,
        resolve: (decision) => {
          signal.removeEventListener('abort', onAbort);
          run.pendingApproval = undefined;
          resolve(decision);
        },
      };
    });
  }

  isWaitingFor(runId: string, callId: string): boolean {
    return this.runs.get(runId)?.pendingApproval?.callId === callId;
  }

  /** 把决定交给正在等待的执行器；没有在等这个调用时返回 false。 */
  deliverApproval(runId: string, callId: string, decision: ApprovalDecision): boolean {
    const pending = this.runs.get(runId)?.pendingApproval;
    if (pending?.callId !== callId) return false;
    pending.resolve(decision);
    return true;
  }
}
// endregion 正在执行的任务
