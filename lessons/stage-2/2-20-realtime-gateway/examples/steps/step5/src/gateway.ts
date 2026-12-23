// 把各部分接起来：HTTP 服务器、WebSocket 握手、连接、任务主题、会话主题、总线、指标和退出。
import { createServer, type Server } from 'node:http';
import { WebSocketServer } from 'ws';
import { createApiKeys } from './auth.ts';
import { createLocalBus, createRedisBus, type Bus } from './bus.ts';
import type { Config } from './config.ts';
import { Connection } from './connection.ts';
import { checkHandshake } from './handshake.ts';
import { startHeartbeat } from './heartbeat.ts';
import { createHttpHandler, rejectUpgrade } from './http.ts';
import type { Logger } from './logger.ts';
import { createMetrics } from './metrics.ts';
import { RunFeeds } from './run-feed.ts';
import { SessionHubs } from './session-hub.ts';
import { createMemoryTicketStore, createRedisTicketStore, type TicketStore } from './tickets.ts';
import { TodoError } from './todo.ts';
import { createUpstream } from './upstream.ts';

/** 单条消息的上限（规格第 4 节）。OWASP 建议 64 KB 以内 */
const MAX_MESSAGE_BYTES = 64 * 1024;

/** 从连上到收完请求头、收完整个请求的时间，每 5 秒检查一次。只连不发、发得极慢的连接靠它断开 */
const HTTP_TIMEOUTS = {
  headersTimeout: 10_000,
  requestTimeout: 30_000,
  connectionsCheckingInterval: 5_000,
};

export interface Gateway {
  server: Server;
  close(): Promise<void>;
}

export function createGateway(config: Config, log: Logger): Gateway {
  const apiKeys = createApiKeys(config.apiKeys);
  const upstream = createUpstream(config.upstreamUrl, config.upstreamTimeoutMs);
  const metrics = createMetrics();
  const connections = new Set<Connection>();
  let closing = false;

  // region 总线和票据
  let bus: Bus;
  let tickets: TicketStore;
  if (config.redisUrl === null) {
    bus = createLocalBus();
    tickets = createMemoryTicketStore(config.ticketTtlMs);
  } else {
    // 和 Redis 重新连上后回上游补齐：sessionHubs 在下面才创建，回调到那时才会被调用
    const redisBus = createRedisBus(config.redisUrl, config.redisPrefix, log, () =>
      sessionHubs.repairAll(),
    );
    bus = redisBus;
    tickets = createRedisTicketStore(redisBus.commands, config.redisPrefix, config.ticketTtlMs);
  }
  // endregion 总线和票据

  const feeds = new RunFeeds({
    upstream,
    log,
    bufferSize: config.runBufferSize,
    idleMs: config.upstreamIdleMs,
    retryMs: config.upstreamRetryMs,
    maxRetries: config.upstreamMaxRetries,
  });
  const sessionHubs = new SessionHubs({ upstream, bus, log, presenceTtlMs: config.presenceTtlMs });

  // region 指标
  const resyncs = metrics.counter('gateway_resync_total', '发出的 resync_required 总数');
  const slowCloses = metrics.counter(
    'gateway_slow_consumer_closes_total',
    '因为慢客户端以 4008 关闭的连接数',
  );
  metrics.gauge('gateway_connections', '当前 WebSocket 连接数', () => connections.size);
  metrics.gauge('gateway_subscriptions', '当前订阅数，含建立中的', () => {
    let total = 0;
    for (const connection of connections) total += connection.subscriptions.size;
    return total;
  });
  metrics.gauge('gateway_upstream_streams', '当前打开的上游事件流请求数', () =>
    upstream.openStreams(),
  );
  metrics.gauge('gateway_redis_connected', 'Redis 是否连着', () => (bus.connected() ? 1 : 0));
  // endregion 指标

  // region 握手与连接
  // 单条消息超过 MAX_MESSAGE_BYTES 时，ws 以关闭码 1009 断开
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const handle = createHttpHandler({ apiKeys, tickets, upstream, hubs: sessionHubs, metrics, log });
  const server = createServer(HTTP_TIMEOUTS, (req, res) => {
    // 没人接住的拒绝会让进程退出，一个请求出错不能断开所有人
    handle(req, res).catch((error: unknown) => {
      log.error({ err: (error as Error).message }, '处理请求出错');
      res.destroy();
    });
  });
  // WebSocket 连接之外，给换票据、健康检查这些短请求留同样多的名额；超过的连接一建立就关掉
  server.maxConnections = config.maxConnections * 2;

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    checkHandshake(req, {
      allowedOrigins: config.allowedOrigins,
      tickets,
      apiKeys,
      closing: () => closing,
      full: () => connections.size >= config.maxConnections,
    })
      .then((result) => {
        if (!result.ok) return rejectUpgrade(socket, result.status, result.code, result.message);
        wss.handleUpgrade(req, socket, head, (ws) => {
          const connection = new Connection(ws, result.apiKey, {
            feeds,
            hubs: sessionHubs,
            maxSubscriptions: config.maxSubscriptions,
            maxMessagesPerSecond: config.maxMessagesPerSecond,
            maxBufferedBytes: config.maxBufferedBytes,
            slowClientTimeoutMs: config.slowClientTimeoutMs,
            closeTimeoutMs: config.closeTimeoutMs,
            onResync: () => resyncs.inc(),
            onSlowClose: () => slowCloses.inc(),
          });
          connections.add(connection);
          ws.on('close', () => connections.delete(connection));
        });
      })
      .catch((error: unknown) => {
        // 起始代码里还没实现的部分：返回 501，消息里写着第几步、改哪个文件
        if (error instanceof TodoError)
          return rejectUpgrade(socket, 501, 'internal_error', error.message);
        log.error({ err: (error as Error).message }, '握手出错');
        rejectUpgrade(socket, 500, 'internal_error', '网关内部错误');
      });
  });

  const stopHeartbeat = startHeartbeat(connections, config.heartbeatMs);
  // endregion 握手与连接

  // region 退出
  async function close(): Promise<void> {
    if (closing) return;
    closing = true;
    stopHeartbeat();
    // 不再接受新连接；已有的 HTTP 长连接在下面关掉
    server.close();
    const closed = [...connections].map(
      (connection) => new Promise<void>((resolve) => connection.ws.once('close', () => resolve())),
    );
    for (const connection of connections) connection.close(1001, 'gateway shutting down');
    feeds.disposeAll();
    sessionHubs.close();
    // 关闭握手最多等 CLOSE_TIMEOUT_MS，到时间 Connection.close 会直接断开
    await Promise.all(closed);
    await bus.close();
    server.closeAllConnections();
  }
  // endregion 退出

  return { server, close };
}
