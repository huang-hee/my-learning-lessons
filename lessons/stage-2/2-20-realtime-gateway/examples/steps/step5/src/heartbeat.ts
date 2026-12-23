// 心跳：每隔 intervalMs 给每条连接发一个 ping 帧；上一轮的 ping 到现在都没收到 pong 的，直接断开。规格 2「HEARTBEAT_MS」。
// 浏览器收到 ping 帧会自动回 pong（RFC 6455 第 5.5.2 节），页面代码不用管；对端已经不在的半开连接回不了，靠它发现。
import type { Connection } from './connection.ts';

export function startHeartbeat(
  connections: ReadonlySet<Connection>,
  intervalMs: number,
): () => void {
  const timer = setInterval(() => {
    for (const connection of connections) {
      // 积压太多时网关自己停下了读取，pong 到了也读不到：这一轮不判断，慢客户端的计时会处理它
      if (connection.ws.isPaused) {
        connection.alive = true;
        continue;
      }
      if (!connection.alive) {
        // 对端没有回应，关闭握手也不会有回应：terminate 直接销毁套接字，不等 closeTimeout
        connection.ws.terminate();
        continue;
      }
      connection.alive = false;
      connection.ws.ping();
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
