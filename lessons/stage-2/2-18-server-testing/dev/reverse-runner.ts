import { TestRunner, type RunnerTestSuite } from 'vitest';

/**
 * 倒序执行每一层的测试和 describe：测试之间互不影响的话，倒过来跑结果一样。
 * 只用在「倒序」那一遍，由 learner.vitest.config.ts 指定。
 */
export default class ReverseRunner extends TestRunner {
  override async onBeforeRunSuite(suite: RunnerTestSuite): Promise<void> {
    suite.tasks.reverse();
    await super.onBeforeRunSuite(suite);
  }
}
