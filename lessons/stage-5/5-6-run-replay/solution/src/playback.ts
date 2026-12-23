export type Player = {
  durationMs: number;
  positionMs: number;
  speed: number;
  /** 上一次结算位置时 performance.now() 的读数；null 表示没在播放 */
  anchorMs: number | null;
};

export type PlayerAction =
  | { type: 'seek'; positionMs: number }
  | { type: 'play' | 'pause' | 'tick'; nowMs: number }
  | { type: 'speed'; speed: number; nowMs: number }
  | { type: 'grow'; durationMs: number };

// region advance
function advance(player: Player, nowMs: number): Player {
  if (player.anchorMs === null) return player;

  const elapsed = Math.max(0, nowMs - player.anchorMs);
  const positionMs = Math.min(player.durationMs, player.positionMs + elapsed * player.speed);
  return {
    ...player,
    positionMs,
    anchorMs: positionMs === player.durationMs ? null : nowMs,
  };
}
// endregion advance

// region player
export function updatePlayer(player: Player, action: PlayerAction): Player {
  switch (action.type) {
    case 'seek':
      return {
        ...player,
        positionMs: Math.max(0, Math.min(action.positionMs, player.durationMs)),
        anchorMs: null,
      };
    case 'play':
      if (player.anchorMs !== null || player.durationMs === 0) return player;
      return {
        ...player,
        positionMs: player.positionMs === player.durationMs ? 0 : player.positionMs,
        anchorMs: action.nowMs,
      };
    case 'pause':
      return { ...advance(player, action.nowMs), anchorMs: null };
    case 'speed':
      return { ...advance(player, action.nowMs), speed: action.speed };
    case 'tick':
      return advance(player, action.nowMs);
    case 'grow': {
      // 停在末尾就是在跟随，新事件到了一起往后走；停在别处的不动
      const following = player.anchorMs === null && player.positionMs === player.durationMs;
      const { durationMs } = action;
      return { ...player, durationMs, positionMs: following ? durationMs : player.positionMs };
    }
  }
}
// endregion player
