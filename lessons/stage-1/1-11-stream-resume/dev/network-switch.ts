import type { ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

// region network-switch
/**
 * 示例页的「断开网络」：开发服务器上的一个开关。
 * 断开时，正在转发的事件流连接立刻被切断；之后发往 /v1/ 的请求连接直接被关掉，页面的 fetch 会以网络错误失败。
 * 恢复后一切照常。它只影响页面和开发服务器之间这一段，Agent 服务里的任务照常执行。
 */
export function networkSwitch(): Plugin {
  let offline = false;
  const streams = new Set<ServerResponse>();
  return {
    name: 'lesson-network-switch',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (url === '/__network') {
          if (req.method === 'POST') {
            offline = !offline;
            if (offline) for (const stream of streams) stream.destroy();
          }
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ offline }));
          return;
        }
        if (url.startsWith('/v1/')) {
          if (offline) {
            req.socket.destroy();
            return;
          }
          if (/^\/v1\/runs\/[^/]+\/events/.test(url)) {
            streams.add(res);
            res.on('close', () => streams.delete(res));
          }
        }
        next();
      });
    },
  };
}
// endregion network-switch
