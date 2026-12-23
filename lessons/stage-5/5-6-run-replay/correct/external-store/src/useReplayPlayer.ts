import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';

type State = { durationMs: number; positionMs: number; speed: number; playing: boolean };

function createPlayer(durationMs: number, startMs: number) {
  let state: State = { durationMs, positionMs: startMs, speed: 1, playing: false };
  // 这一段播放从哪个位置、哪个时刻开始
  let from = { positionMs: startMs, at: 0 };
  const listeners = new Set<() => void>();
  const set = (change: Partial<State>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const place = () =>
    Math.min(state.durationMs, from.positionMs + (performance.now() - from.at) * state.speed);
  const settle = () => {
    if (!state.playing) return;
    const positionMs = place();
    from = { positionMs, at: performance.now() };
    set({ positionMs, playing: positionMs < state.durationMs });
  };
  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tick: () => {
      const positionMs = place();
      if (state.playing) set({ positionMs, playing: positionMs < state.durationMs });
    },
    play: () => {
      if (state.playing || state.durationMs === 0) return;
      const positionMs = state.positionMs >= state.durationMs ? 0 : state.positionMs;
      from = { positionMs, at: performance.now() };
      set({ positionMs, playing: true });
    },
    pause: () => {
      settle();
      set({ playing: false });
    },
    seek: (positionMs: number) =>
      set({ positionMs: Math.min(state.durationMs, Math.max(0, positionMs)), playing: false }),
    changeSpeed: (speed: number) => {
      settle();
      set({ speed });
    },
    grow: (durationMs: number) => {
      const following = !state.playing && state.positionMs >= state.durationMs;
      set(following ? { durationMs, positionMs: durationMs } : { durationMs });
    },
  };
}

export function useReplayPlayer(durationMs: number, startMs: number) {
  const [store] = useState(() => createPlayer(durationMs, startMs));
  const { positionMs, speed, playing } = useSyncExternalStore(store.subscribe, store.get);
  useLayoutEffect(() => store.grow(durationMs), [store, durationMs]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(store.tick, 50);
    return () => clearInterval(timer);
  }, [store, playing]);
  const { play, pause, seek, changeSpeed } = store;
  return { positionMs, speed, playing, play, pause, seek, changeSpeed };
}
