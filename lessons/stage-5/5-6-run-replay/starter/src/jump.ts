import type { ReplayEntry } from './replay.ts';

/** 第 3 步：相邻的事件在哪里 */
export function jump(
  entries: readonly ReplayEntry[],
  playMs: number,
  direction: 'previous' | 'next',
): number {
  void entries;
  void direction;
  return playMs;
}

/** 第 3 步：时间条上按下这个键该去哪里；返回 null 表示这个键不归时间条管 */
export function seekByKey(
  entries: readonly ReplayEntry[],
  playMs: number,
  key: string,
): number | null {
  void entries;
  void playMs;
  void key;
  return null;
}
