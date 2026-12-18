import type { ReplayEntry } from './events.ts';

// #region jump
export function jump(
  timeline: readonly ReplayEntry[],
  positionMs: number,
  direction: 'previous' | 'next',
): number {
  if (direction === 'next') {
    return timeline.find(({ offsetMs }) => offsetMs > positionMs)?.offsetMs ?? positionMs;
  }

  let previous = 0;
  for (const { offsetMs } of timeline) {
    if (offsetMs >= positionMs) break;
    previous = offsetMs;
  }
  return previous;
}
// #endregion jump
