import { fileURLToPath } from 'node:url';
import type { Reporter, TestCase, TestModule, Vitest } from 'vitest/node';
import { UNSUPPORTED } from '../reporters/unsupported.ts';
import { PROGRESS_ENV, writeProgress } from './write.ts';

const SETUP = fileURLToPath(new URL('./vitest-setup.ts', import.meta.url));
/** 别的报告器可能在用例结束后改说明（如附上服务端的报错），过一会儿再看一次 */
const REWRITE_MS = 500;

/**
 * 边跑边记下每条用例的结果，由判题命令加在 Vitest 的参数里。
 * 用例的状态由测试进程隔一段时间才报一次，被测代码陷入同步的死循环时就报不出来了，
 * 所以开始和结束另由 vitest-setup.ts 在测试进程里直接写。
 */
export default class ProgressReporter implements Reporter {
  readonly #path = process.env[PROGRESS_ENV];

  onInit(vitest: Vitest): void {
    if (this.#path === undefined) return;
    for (const project of vitest.projects) project.config.setupFiles.push(SETUP);
  }

  onTestRunStart(specifications: readonly unknown[]): void {
    writeProgress(this.#path, { type: 'files', count: specifications.length });
  }

  onTestModuleCollected(module: TestModule): void {
    const names = [...module.children.allTests()].map((test) => test.fullName);
    writeProgress(this.#path, { type: 'list', names });
  }

  onTestCaseResult(test: TestCase): void {
    const first = describe(test);
    if (first === undefined) return;
    writeProgress(this.#path, first);
    if (first.state !== 'failed') return;
    setTimeout(() => {
      const later = describe(test);
      if (later !== undefined && later.message !== first.message) writeProgress(this.#path, later);
    }, REWRITE_MS).unref();
  }
}

function describe(test: TestCase) {
  const { state, errors } = test.result();
  if (state === 'pending') return undefined;
  const [error] = errors ?? [];
  const reason = test.annotations().find(({ type }) => type === UNSUPPORTED)?.message;
  return {
    type: 'case' as const,
    name: test.fullName,
    state,
    ...(error === undefined
      ? {}
      : {
          message: error.message,
          body: [error.stack ?? `${error.name}: ${error.message}`, error.diff]
            .filter((part) => part !== undefined)
            .join('\n\n'),
        }),
    ...(reason === undefined ? {} : { message: `${UNSUPPORTED}：${reason}` }),
  };
}
