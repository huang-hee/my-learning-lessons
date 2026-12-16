import { appendFileSync } from 'node:fs';
import type { Reporter, SerializedError, TestCase, TestModule } from 'vitest/node';

/**
 * 把每个测试的开始和结果逐行写进结果文件（JSON Lines）。出自 1.13 的 result-reporter.ts，
 * 结果文件的路径改成从构造参数传入。
 * 边跑边写：测试卡死、进程被强制结束时，已经跑完的结果和卡在哪个测试都还在。
 */

export type ResultLine =
  | { type: 'start'; module: string; test: string }
  | {
      type: 'result';
      module: string;
      test: string;
      state: string;
      error?: string;
      assertionCalls?: number;
    }
  | { type: 'module'; module: string; errors: string[] }
  | { type: 'end'; errors: string[] };

function describeError(error: SerializedError | { message?: string; name?: string }): string {
  const message = error.message ?? '';
  return error.name && error.name !== 'Error' && !message.startsWith(error.name)
    ? `${error.name}: ${message}`
    : message;
}

export default class ResultReporter implements Reporter {
  readonly #output: string;

  constructor(output: string) {
    this.#output = output;
  }

  #write(line: ResultLine): void {
    appendFileSync(this.#output, `${JSON.stringify(line)}\n`);
  }

  onTestCaseReady(testCase: TestCase): void {
    this.#write({
      type: 'start',
      module: testCase.module.relativeModuleId,
      test: testCase.fullName,
    });
  }

  onTestCaseResult(testCase: TestCase): void {
    const result = testCase.result();
    const calls = (testCase.meta() as Record<string, unknown>)['assertionCalls'];
    this.#write({
      type: 'result',
      module: testCase.module.relativeModuleId,
      test: testCase.fullName,
      state: result.state,
      ...(result.state === 'failed' && result.errors[0] !== undefined
        ? { error: describeError(result.errors[0]) }
        : {}),
      ...(typeof calls === 'number' ? { assertionCalls: calls } : {}),
    });
  }

  onTestModuleEnd(testModule: TestModule): void {
    this.#write({
      type: 'module',
      module: testModule.relativeModuleId,
      errors: testModule.errors().map(describeError),
    });
  }

  onTestRunEnd(_modules: readonly TestModule[], unhandledErrors: readonly SerializedError[]): void {
    this.#write({ type: 'end', errors: unhandledErrors.map(describeError) });
  }
}
