import type { ReactElement, Ref } from 'react';
import { formatOffset } from './format.ts';
import { realOffset } from './normalizeReplay.ts';
import type { Replay } from './replay.ts';

// region props
export type TimeBarProps = {
  replay: Replay;
  positionMs: number;
  /** 到这个位置为止有几条事件 */
  count: number;
  onSeek: (playMs: number) => void;
  ref?: Ref<HTMLInputElement>;
};
// endregion props

/** 第 3 步：现在能用鼠标拖，按方向键一次只走 1 毫秒 */
export function TimeBar({ replay, positionMs, onSeek, ref }: TimeBarProps): ReactElement {
  const { entries, durationMs } = replay;
  return (
    <input
      ref={ref}
      id="playhead"
      type="range"
      min={0}
      max={durationMs}
      value={Math.floor(positionMs)}
      disabled={durationMs === 0}
      aria-valuetext={formatOffset(realOffset(entries, positionMs))}
      onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
    />
  );
}
