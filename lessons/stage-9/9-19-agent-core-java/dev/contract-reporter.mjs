import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { adviceFor, dropUnrelated, findErrors } from './java-errors.mjs';

/** 一条要求最多附几个服务端的异常 */
const MAX_ERRORS = 3;
/** 这么多条要求都等满了时限才失败时，说明任务普遍不会结束，剩下的不再跑 */
const MAX_TIMEOUTS = 4;
/** 正常的失败几秒内就有结果，等满 10 秒的是在等一个不会来的事件 */
const TIMEOUT_MS = 10_000;
/** 同一个实例上接连两个任务都没有开始执行，契约测试会这样写。后面的每一条都只会是同样的结果 */
const NEVER_STARTS = /执行器很可能没有开始执行任务/;

const { MLL_JUDGE_DIR: runDir = '.', MLL_JUDGE_PREFIX: prefix = '' } = process.env;

/**
 * 契约测试的 Vitest 报告器，给学习者的说明做两件事：
 * - 把用例运行期间服务端日志里的异常附到失败说明里：类型、原文，以及练习代码的哪一行。
 *   契约测试只看得到 HTTP 响应，判题让每个实例把日志另写一份到 logs/ 里；
 * - 任务普遍卡住时提前结束，不让学习者等到判题超时、什么说明都看不到。
 */
export default class ContractReporter {
  #timeouts = 0;

  onInit(vitest) {
    this.vitest = vitest;
  }

  async onTestCaseResult(testCase) {
    const { state, errors } = testCase.result();
    const time = testCase.diagnostic();
    const [error] = errors ?? [];
    if (state !== 'failed' || error === undefined || time === undefined) return;

    const slow = time.duration >= TIMEOUT_MS && (this.#timeouts += 1) === MAX_TIMEOUTS;
    if (slow || NEVER_STARTS.test(error.message)) {
      writeFileSync(join(runDir, 'stopped'), '');
      void this.vitest.cancelCurrentRun('test-failure');
    }

    // 响应可能比日志先到
    await sleep(50);
    const raised = serverErrors(time.startTime, time.startTime + time.duration + 50);
    if (raised.length === 0) return;
    // 「期望」「实际」两行要留在最后，判题按它们拆出期望值和实际值
    const [message, ...values] = error.message.split(/\n(?=\s*期望[：:])/);
    error.message = [
      message,
      '这条用例运行期间，服务端的日志里有异常：',
      ...raised.map((text) => `  ${text}`),
      ...adviceFor(raised),
      ...values,
    ].join('\n');
  }
}

function serverErrors(start, end) {
  const dir = join(runDir, 'logs');
  if (!existsSync(dir)) return [];
  const errors = readdirSync(dir).flatMap((file) => {
    // 每条日志以时间开头，后面跟着的异常和栈没有，归到它前面那一条
    let wanted = false;
    const lines = readFileSync(join(dir, file), 'utf8')
      .split('\n')
      .filter((line) => {
        const at = Date.parse(/^\d{4}-\d\d-\d\dT\S+/.exec(line)?.[0] ?? '');
        if (!Number.isNaN(at)) wanted = at >= start && at <= end;
        return wanted;
      });
    return findErrors(lines.join('\n'), prefix);
  });
  return dropUnrelated([...new Set(errors)]).slice(-MAX_ERRORS);
}
