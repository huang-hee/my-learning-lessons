import { readRules } from './css-rules.ts';
import type { CssFile } from './css-rules.ts';

// #region contrast
/** 对比度：1 到 21，不取整。颜色写成 #rrggbb */
export function contrastRatio(first: string, second: string): number {
  void first;
  void second;
  return 1;
}
// #endregion contrast

export interface TokenProblem {
  file: string;
  line: number;
  token: string;
  message: string;
}

// #region find-problems
export function findTokenProblems(files: readonly CssFile[]): TokenProblem[] {
  readRules(files);
  return [];
}
// #endregion find-problems
