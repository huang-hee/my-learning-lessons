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
      return { ...player, anchorMs: null };
    case 'speed':
      return { ...player, speed: action.speed };
    case 'tick':
      return player;
  }
}
