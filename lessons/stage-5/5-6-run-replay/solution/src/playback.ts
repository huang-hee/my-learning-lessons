export type Player = {
  durationMs: number;
  positionMs: number;
  speed: number;
  anchorMs: number | null;
};

type PlayerAction =
  | { type: 'seek'; positionMs: number }
  | { type: 'play' | 'pause' | 'tick'; nowMs: number }
  | { type: 'speed'; speed: number; nowMs: number };

// #region advance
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
// #endregion advance

// #region player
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
  }
}
// #endregion player
