import { appendFileSync } from 'node:fs';
import type { CaseResult } from '../reporters/types.ts';

/**
 * 判题的进展记录：各语言的判题一边跑一边往这个文件里写，每行一个事件。
 * 报告要等全部用例跑完才写得出来，判题超时被强制结束时，已经有的结果只能从这里读。
 */

/** 环境变量的名字，值是记录文件的路径。判题工具读到后从环境里去掉，不传给用例自己启动的程序 */
export const PROGRESS_ENV = 'MLL_JUDGE_PROGRESS';

export type ProgressEvent =
  /** 还没开始跑用例时在做什么，如「编译」 */
  | { type: 'phase'; text: string }
  /** 一共有几个测试文件；每开始一个，写一次 list */
  | { type: 'files'; count: number }
  /** 知道了哪些要求要判，按判题的顺序 */
  | { type: 'list'; names: string[] }
  | { type: 'start'; name: string; at: number }
  /** 测试工具给的原文，读的时候再整理成说明 */
  | {
      type: 'case';
      name: string;
      state: 'passed' | 'failed' | 'skipped';
      message?: string;
      body?: string;
    }
  | { type: 'result'; result: CaseResult }
  /** 全部要求当前的结果，代替前面的记录 */
  | { type: 'snapshot'; results: CaseResult[]; running?: string };

export function writeProgress(path: string | undefined, event: ProgressEvent): void {
  if (path === undefined || path === '') return;
  try {
    appendFileSync(path, `${JSON.stringify(event)}\n`);
  } catch {
    // 记录只在超时时有用，写不进去不影响判题
  }
}

/** 取出记录文件的路径，并从环境里去掉：用例启动的程序里可能也有判题工具，不要接着写同一个文件 */
export function takeProgressPath(): string | undefined {
  const path = process.env[PROGRESS_ENV];
  delete process.env[PROGRESS_ENV];
  return path;
}
