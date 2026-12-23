import type { ReplayEntry } from './replay.ts';

// region jump
/** 相邻的事件在哪里。落在同一毫秒的几条事件算一个位置 */
export function jump(
  entries: readonly ReplayEntry[],
  playMs: number,
  direction: 'previous' | 'next',
): number {
  if (direction === 'next') {
    return entries.find((entry) => entry.playMs > playMs)?.playMs ?? playMs;
  }
  return entries.findLast((entry) => entry.playMs < playMs)?.playMs ?? 0;
}
// endregion jump

// region seek-key
/** 时间条上按下这个键该去哪里；返回 null 表示这个键不归时间条管 */
export function seekByKey(
  entries: readonly ReplayEntry[],
  playMs: number,
  key: string,
): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return jump(entries, playMs, 'next');
    case 'ArrowLeft':
    case 'ArrowDown':
      return jump(entries, playMs, 'previous');
    case 'PageUp':
    case 'PageDown': {
      const direction = key === 'PageUp' ? 'next' : 'previous';
      let target = playMs;
      for (let left = Math.max(5, entries.length / 10); left > 0; left -= 1) {
        target = jump(entries, target, direction);
      }
      return target;
    }
    case 'Home':
      return 0;
    case 'End':
      return entries.at(-1)?.playMs ?? 0;
    default:
      return null;
  }
}
// endregion seek-key
