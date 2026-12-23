import type { ReplayEntry } from './replay.ts';

const positionsOf = (entries: readonly ReplayEntry[]) => [
  ...new Set([0, ...entries.map((entry) => entry.playMs)]),
];

/** 在位置数组里挪几格；停在两格之间时，先算到靠近的那一格 */
function move(entries: readonly ReplayEntry[], playMs: number, by: number): number {
  const positions = positionsOf(entries);
  const passed = positions.filter((position) => position <= playMs).length - 1;
  const between = positions[passed] !== playMs && by < 0 ? 1 : 0;
  return positions[Math.min(positions.length - 1, Math.max(0, passed + by + between))]!;
}

export const jump = (
  entries: readonly ReplayEntry[],
  playMs: number,
  direction: 'previous' | 'next',
) => move(entries, playMs, direction === 'next' ? 1 : -1);

export function seekByKey(
  entries: readonly ReplayEntry[],
  playMs: number,
  key: string,
): number | null {
  const far = positionsOf(entries).length;
  const moves = new Map([
    ['ArrowRight', 1],
    ['ArrowUp', 1],
    ['ArrowLeft', -1],
    ['ArrowDown', -1],
    ['PageUp', 10],
    ['PageDown', -10],
    ['Home', -far],
    ['End', far],
  ]);
  const by = moves.get(key);
  return by === undefined ? null : move(entries, playMs, by);
}
