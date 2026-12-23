/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
// 心跳：每隔 intervalMs 给每条连接发一个 ping 帧；上一轮的 ping 到现在都没收到 pong 的，直接断开。规格 2「HEARTBEAT_MS」。
// 浏览器收到 ping 帧会自动回 pong（RFC 6455 第 5.5.2 节），页面代码不用管；对端已经不在的半开连接回不了，靠它发现。
import type { Connection } from './connection.ts';

/**
 * 第 5 步：每隔 intervalMs 遍历一遍连接：上一轮发了 ping、到现在 connection.alive 还是 false 的，
 * 用 ws.terminate() 断开；其余的把 alive 设为 false 再发 ws.ping()（收到 pong 时 Connection 会把它设回 true）。
 * 网关自己停止读取的连接（ws.isPaused，第 6 步会用到）这一轮跳过，alive 设回 true：pong 到了也读不到，不能算它没回应。
 * 返回停止心跳的函数，退出时调用。
 */
export function startHeartbeat(
  connections: ReadonlySet<Connection>,
  intervalMs: number,
): () => void {
  return () => {};
}
