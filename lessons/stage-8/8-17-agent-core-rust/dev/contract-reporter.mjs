import { record, stopJudging } from './judge-log.mjs';

/** 这么多条要求都等满了时限才失败时，说明任务普遍不会结束，剩下的不再跑 */
const MAX_TIMEOUTS = 8;
/** 正常的失败几秒内就有结果：还没实现的返回 501，不执行的任务 5 秒后报「仍是 queued」 */
const TIMEOUT_MS = 10_000;

/**
 * 契约测试的 Vitest 报告器：
 * - 记下每条用例的起止时间，explain.mjs 靠它找出运行期间服务端的报错；
 * - 任务普遍卡住时提前结束，不让学习者等到判题超时、什么说明都看不到。
 */
export default class ContractReporter {
  #timeouts = 0;

  onInit(vitest) {
    this.vitest = vitest;
  }

  onTestCaseResult(testCase) {
    const { state } = testCase.result();
    const { startTime, duration } = testCase.diagnostic() ?? {};
    record({
      name: testCase.fullName,
      file: testCase.module.moduleId,
      mode: testCase.options.mode,
      start: startTime,
      end: startTime + duration,
    });
    if (state !== 'failed' || !(duration >= TIMEOUT_MS)) return;
    this.#timeouts += 1;
    if (this.#timeouts === MAX_TIMEOUTS) {
      stopJudging();
      void this.vitest.cancelCurrentRun('test-failure');
    }
  }
}
