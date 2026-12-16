// 自测组与组内题目之间的约定：题目判定后把第一次作答结果报给自测组
import { createContext } from 'react';

export interface SelfCheckReporter {
  /** 题目判定时调用；自测组只记每道题的第一次 */
  report: (index: number, correct: boolean) => void;
}

/** 不在自测组里时为 null，题目照常单独工作 */
export const SelfCheckContext = createContext<SelfCheckReporter | null>(null);

/** 题目在自测组里的序号 */
export const SelfCheckIndexContext = createContext<number | null>(null);
