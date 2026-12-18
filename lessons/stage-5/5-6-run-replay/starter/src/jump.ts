import type { ReplayEntry } from './events.ts';

export function jump(
  timeline: readonly ReplayEntry[],
  positionMs: number,
  direction: 'previous' | 'next',
): number {
  if (direction === 'next') {
    return timeline.find(({ offsetMs }) => offsetMs >= positionMs)?.offsetMs ?? positionMs;
  }
  return positionMs;
}
