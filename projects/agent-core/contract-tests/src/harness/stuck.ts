import { randomUUID } from 'node:crypto';
import { noteInRun, notesInRun } from './target.ts';

/** 规格：任务创建后必须在这个时间内离开 queued。 */
export const QUEUED_LIMIT_MS = 5000;
/** 本次运行里从没有任务开始执行过时，新启动的实例只等这么久 */
const SHORT_LIMIT_MS = 2000;
const CONFIRM_MS = 1000;
const QUICK_MS = 100;

let movedInRun = false;

/**
 * 任务一直停在 queued 的实例，不必让每条用例都等满 5 秒。
 *
 * 只有违反了规格的实现才会走到这里：一条任务满 5 秒仍是 queued（记为 firstId），而且从那以后
 * 这个实例上没有任何任务离开过 queued。之后每条任务仍要先确认自己和 firstId 都还是 queued：
 * - 第二条等 1 秒：只弄丢了一条任务、其他任务照常执行的实现，会在这时离开 queued；
 * - 再往后的等 100 毫秒。
 * 看到任何任务开始执行，就恢复按 5 秒判断。
 *
 * 另启动的实例重新按 5 秒判断；只有两个实例都等满过 5 秒、而且本次运行还没有任何任务开始执行过，才缩成 2 秒。
 */
export class StuckQueue {
  #firstId: string | undefined;
  #confirmed = false;

  /** 等了多久仍是 queued 就可以下结论 */
  get limitMs(): number {
    if (this.#firstId !== undefined) return this.#confirmed ? QUICK_MS : CONFIRM_MS;
    const never = !movedInRun && notesInRun('task-moved') === 0 && notesInRun('queue-stuck') >= 2;
    return never ? SHORT_LIMIT_MS : QUEUED_LIMIT_MS;
  }

  /** 留着不取消的那条任务：它离开 queued，说明执行器又动了 */
  get firstId(): string | undefined {
    return this.#firstId;
  }

  /** 一条任务等满 limitMs 仍是 queued */
  record(runId: string): void {
    if (this.#firstId === undefined) {
      this.#firstId = runId;
      noteInRun(`queue-stuck-${randomUUID()}`);
    } else if (runId !== this.#firstId) this.#confirmed = true;
  }

  /** 看到有任务离开了 queued */
  moved(): void {
    this.#firstId = undefined;
    this.#confirmed = false;
    if (!movedInRun) noteInRun('task-moved');
    movedInRun = true;
  }
}

/** 每条用例都写成一样的，判题结果里合成一条 */
export const STUCK_MESSAGE =
  `任务创建后仍是 queued，没有开始执行：执行器没有启动，或者没有取到新任务\n` +
  `期望：创建后 ${QUEUED_LIMIT_MS / 1000} 秒内开始执行，离开 queued\n实际：一直是 queued`;
