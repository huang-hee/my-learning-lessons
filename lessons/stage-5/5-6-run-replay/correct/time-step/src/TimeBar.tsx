import type { KeyboardEvent, ReactElement, Ref } from 'react';
import { formatOffset } from './format.ts';
import { realOffset } from './normalizeReplay.ts';
import type { Replay } from './replay.ts';

export type TimeBarProps = {
  replay: Replay;
  positionMs: number;
  count: number;
  onSeek: (playMs: number) => void;
  ref?: Ref<HTMLInputElement>;
};

const steps: Partial<Record<string, number>> = {
  ArrowRight: 100,
  ArrowUp: 100,
  ArrowLeft: -100,
  ArrowDown: -100,
  PageUp: 1000,
  PageDown: -1000,
  Home: -Infinity,
  End: Infinity,
};

export function TimeBar({ replay, positionMs, onSeek, ref }: TimeBarProps): ReactElement {
  function onKeyDown(event: KeyboardEvent) {
    const move = steps[event.key];
    if (move === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    onSeek(Math.min(replay.durationMs, Math.max(0, positionMs + move)));
  }
  return (
    <input
      type="range"
      id="playhead"
      ref={ref}
      max={replay.durationMs}
      value={Math.round(positionMs)}
      aria-valuetext={formatOffset(realOffset(replay.entries, positionMs))}
      onChange={(event) => onSeek(Number(event.target.value))}
      onKeyDown={onKeyDown}
    />
  );
}
