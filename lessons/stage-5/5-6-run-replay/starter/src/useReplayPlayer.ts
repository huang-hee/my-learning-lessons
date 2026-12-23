// 把播放器接到页面的时钟上。这个文件是现成的，练习里不用改。
import { useEffect, useLayoutEffect, useReducer } from 'react';
import { updatePlayer } from './playback.ts';

export function useReplayPlayer(durationMs: number, startMs: number) {
  const [player, dispatch] = useReducer(updatePlayer, {
    durationMs,
    positionMs: startMs,
    speed: 1,
    anchorMs: null,
  });
  const playing = player.anchorMs !== null;

  // 录制变长了。用 layout effect，画面不会先闪一下旧位置
  useLayoutEffect(() => dispatch({ type: 'grow', durationMs }), [durationMs]);

  useEffect(() => {
    if (!playing) return;
    const timerId = window.setInterval(() => {
      dispatch({ type: 'tick', nowMs: performance.now() });
    }, 50);
    return () => window.clearInterval(timerId);
  }, [playing]);

  return {
    positionMs: player.positionMs,
    speed: player.speed,
    playing,
    play: () => dispatch({ type: 'play', nowMs: performance.now() }),
    pause: () => dispatch({ type: 'pause', nowMs: performance.now() }),
    seek: (positionMs: number) => dispatch({ type: 'seek', positionMs }),
    changeSpeed: (speed: number) => dispatch({ type: 'speed', speed, nowMs: performance.now() }),
  };
}
