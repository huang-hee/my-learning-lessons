import type { Graph } from './workflow.ts';

export type History = {
  /** 每一步编辑之前的图，最近的在最后 */
  past: readonly Graph[];
  /** 撤销掉的图，下一次重做的在最前 */
  future: readonly Graph[];
  /** 正在拖动时，拖动开始之前的图 */
  dragStart?: Graph | undefined;
  /** 最近一步能不能继续合并：什么操作，什么时候 */
  last?: { key: string; at: number } | undefined;
};

export const emptyHistory: History = { past: [], future: [] };
export const canUndo = ({ past }: History) => past.length > 0;
export const canRedo = ({ future }: History) => future.length > 0;

/** 第 1 步：两张图要存进文件的内容是不是一样。选中、拖动、尺寸不算 */
export function sameContent(a: Graph, b: Graph): boolean {
  void [a, b];
  return true;
}

/**
 * 图从 before 变成了 after，历史该怎么变。
 * key 说明这是什么操作、改的是谁，相同的 key 挨得近就并进上一步。不给 key 就总是单独一步
 */
export function record(history: History, before: Graph, after: Graph, key?: string): History {
  // 第 1 步
  void [before, after, key];
  return history;
}

export type Step = { graph: Graph; history: History };

/** 没有可以撤销的，或者正在拖动，返回 undefined */
export function undo({ past, future, dragStart }: History, now: Graph): Step | undefined {
  // 第 1 步
  void [past, future, dragStart, now];
  return undefined;
}

export function redo({ past, future, dragStart }: History, now: Graph): Step | undefined {
  // 第 1 步
  void [past, future, dragStart, now];
  return undefined;
}
