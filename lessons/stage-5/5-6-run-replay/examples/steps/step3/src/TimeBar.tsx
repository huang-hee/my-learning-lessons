// region imports
import type { ReactElement, Ref } from 'react';
import { eventLabels, formatOffset } from './format.ts';
import { seekByKey } from './jump.ts';
import { realOffset } from './normalizeReplay.ts';
import type { Replay } from './replay.ts';
// endregion imports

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

// region time-bar
export function TimeBar({ replay, positionMs, count, onSeek, ref }: TimeBarProps): ReactElement {
  const { entries, durationMs } = replay;
  const current = entries[count - 1];
  const place = current
    ? `，${eventLabels[current.event.type]}，第 ${count} 条，共 ${entries.length} 条`
    : '';
  return (
    <input
      ref={ref}
      id="playhead"
      type="range"
      min={0}
      max={durationMs}
      value={Math.floor(positionMs)}
      disabled={durationMs === 0}
      aria-valuetext={formatOffset(realOffset(entries, positionMs)) + place}
      onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const target = seekByKey(entries, positionMs, event.key);
        if (target === null) return;
        // 不拦下来的话，浏览器还会按 step 再走 1 毫秒
        event.preventDefault();
        onSeek(target);
      }}
    />
  );
}
// endregion time-bar
