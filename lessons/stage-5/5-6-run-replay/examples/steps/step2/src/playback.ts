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

/** 第 4 步：现在只会定位，不会播放，也不会跟随新事件 */
export function updatePlayer(player: Player, action: PlayerAction): Player {
  switch (action.type) {
    case 'seek':
      return { ...player, positionMs: Math.max(0, Math.min(action.positionMs, player.durationMs)) };
    case 'grow':
      return { ...player, durationMs: action.durationMs };
    default:
      return player;
  }
}
