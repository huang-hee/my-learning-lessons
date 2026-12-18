import { useEffect, useReducer } from 'react';
import { updatePlayer } from './playback.ts';

export function useReplayPlayer(durationMs: number) {
  const [player, dispatch] = useReducer(updatePlayer, {
    durationMs,
    positionMs: 0,
    speed: 1,
    anchorMs: null,
  });
  const playing = player.anchorMs !== null;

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
