// 执行循环在人工确认处怎样挂起、怎样恢复，被取消或服务重启时又会怎样。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/approval-wait.ts
//
// 挂起：执行器 await 一个 Promise，把它的 resolve 存进 Map。恢复：确认接口按任务 id 找到 resolve 并调用。
// 写法和参考实现 runner/active-runs.ts 的 waitForApproval、deliverApproval 一样，只是去掉了数据库和事件。

import { setTimeout as sleep } from 'node:timers/promises';

type Decision = 'approve' | 'reject';

let started = performance.now();
const log = (text: string) =>
  console.log(`[${((performance.now() - started) / 1000).toFixed(2)}s] ${text}`);

// region pending
/** 进程内存里的「谁在等确认」：任务 id → 唤醒它的函数。 */
class PendingApprovals {
  private readonly waiting = new Map<string, (decision: Decision) => void>();

  wait(runId: string, signal: AbortSignal): Promise<Decision> {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.waiting.delete(runId);
        reject(signal.reason as Error);
      };
      // 开始等之前就已经取消了：直接结束，不登记
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.set(runId, (decision) => {
        // 拿到决定后不再需要监听取消，移除它，免得取消信号上越积越多
        signal.removeEventListener('abort', onAbort);
        this.waiting.delete(runId);
        resolve(decision);
      });
    });
  }

  /** 确认接口调用：有人在等就唤醒它，返回 true；没人在等返回 false。 */
  deliver(runId: string, decision: Decision): boolean {
    const resolve = this.waiting.get(runId);
    if (resolve === undefined) return false;
    resolve(decision);
    return true;
  }
}
// endregion pending

// region executor
async function executor(pending: PendingApprovals, runId: string, signal: AbortSignal) {
  log('执行器：模型要调用 save_note，写入 tool.approval_required，开始等待');
  try {
    const decision = await pending.wait(runId, signal);
    log(`执行器：拿到决定 ${decision}，接着执行工具、请求下一步模型`);
  } catch (error) {
    log(`执行器：等待被中断（${(error as Error).name}），不再继续`);
  }
}
// endregion executor

// region run
console.log('① 用户确认');
let pending = new PendingApprovals();
let controller = new AbortController();
let running = executor(pending, 'run_1', controller.signal);
await sleep(300);
log(`确认接口：收到 approve，唤醒执行器：${pending.deliver('run_1', 'approve')}`);
await running;

console.log('② 等待时取消');
started = performance.now();
pending = new PendingApprovals();
controller = new AbortController();
running = executor(pending, 'run_2', controller.signal);
await sleep(300);
log('取消接口：写入 run.cancelled，再通知执行器停下');
controller.abort();
await running;
log(`确认接口：再收到 approve，唤醒执行器：${pending.deliver('run_2', 'approve')}`);

console.log('③ 等待时服务重启');
started = performance.now();
pending = new PendingApprovals();
void executor(pending, 'run_3', new AbortController().signal);
await sleep(300);
log('服务重启：进程退出，内存里的 Map 和等待中的 Promise 一起消失');
pending = new PendingApprovals();
log(`确认接口：新进程收到 approve，唤醒执行器：${pending.deliver('run_3', 'approve')}`);
// endregion run
