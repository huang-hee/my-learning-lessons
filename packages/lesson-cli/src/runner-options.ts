/** cargo.ts 交给 cargo-runner.ts 的参数，经过 Cargo 传递，所以放在环境变量里。 */
export interface RunnerOptions {
  /** 用例的函数名 */
  ids: string[];
  outcomePath: string;
  caseTimeoutMs: number;
  /** 到这个时刻（毫秒时间戳）必须写出结果 */
  deadline: number;
  memoryLimit?: number;
}

/** 环境变量的名字，值是 RunnerOptions 的 JSON */
export const RUNNER_OPTIONS = 'LESSON_CARGO_RUNNER';
