// 实例之间的消息总线：多实例时用 Redis 发布订阅转发会话通知和在线人数，单实例时什么都不做。规格 8.1、8.2。
// 发布订阅最多投递一次，丢了的通知由 session-hub.ts 回上游按序号补，这里不保证送达。
import type { Logger } from './logger.ts';
import { createRedis, type AppRedis } from './redis.ts';

// region 类型
export type BusMessage =
  | {
      kind: 'run.created';
      session_id: string;
      seq: number;
      run_id: string;
      input: string;
      at: string;
    }
  | { kind: 'presence'; session_id: string; instance: string; count: number };

export interface Bus {
  /** 开始接收这个会话的消息；Redis 不可用时不抛错，等重连后再补上订阅 */
  subscribe(sessionId: string, handler: (message: BusMessage) => void): Promise<void>;
  unsubscribe(sessionId: string): Promise<void>;
  /** 发布；Redis 不可用时抛错，调用方自己决定要不要管 */
  publish(message: BusMessage): Promise<void>;
  connected(): boolean;
  close(): Promise<void>;
}
// endregion 类型

// region 单实例
export function createLocalBus(): Bus {
  return {
    subscribe: async () => {},
    unsubscribe: async () => {},
    publish: async () => {},
    connected: () => false,
    close: async () => {},
  };
}
// endregion 单实例

// region Redis
export interface RedisBus extends Bus {
  /** 票据存储和发布用的那条连接 */
  readonly commands: AppRedis;
}

export function createRedisBus(
  url: string,
  prefix: string,
  log: Logger,
  onReconnect: () => void,
): RedisBus {
  const channelOf = (sessionId: string) => `${prefix}session:${sessionId}`;
  /** 想要接收的频道，和已经订阅成功的频道。断线期间订阅失败的，重连后补上 */
  const wanted = new Map<string, (raw: string) => void>();
  const active = new Set<string>();

  async function subscribeChannel(channel: string, listener: (raw: string) => void): Promise<void> {
    try {
      await subscriber.client.subscribe(channel, listener);
      // 等订阅成功的这段时间里会话可能已经没人了（unsubscribe 已经执行过）：这时不再记进 active
      if (wanted.get(channel) === listener) active.add(channel);
    } catch (error) {
      log.warn({ err: (error as Error).message, channel }, '订阅 Redis 频道失败，重连后再试');
    }
  }

  const commands = createRedis(url, log);
  // 订阅用单独一条连接，只收消息；它断线期间发布的消息收不到，重连后要回上游补
  const subscriber = createRedis(url, log, () => {
    void (async () => {
      for (const [channel, listener] of wanted) {
        if (!active.has(channel)) await subscribeChannel(channel, listener);
      }
      onReconnect();
    })();
  });

  return {
    commands,
    async subscribe(sessionId, handler) {
      const channel = channelOf(sessionId);
      const listener = (raw: string) => {
        try {
          handler(JSON.parse(raw) as BusMessage);
        } catch (error) {
          log.warn({ err: (error as Error).message, channel }, '收到格式不对的频道消息');
        }
      };
      wanted.set(channel, listener);
      await subscribeChannel(channel, listener);
    },
    async unsubscribe(sessionId) {
      const channel = channelOf(sessionId);
      wanted.delete(channel);
      active.delete(channel);
      await subscriber.client.unsubscribe(channel).catch(() => {});
    },
    async publish(message) {
      await commands.client.publish(channelOf(message.session_id), JSON.stringify(message));
    },
    connected: () => commands.connected() && subscriber.connected(),
    close() {
      // destroy 立即断开，不等在途的命令：退出时不需要它们的结果
      commands.client.destroy();
      subscriber.client.destroy();
      return Promise.resolve();
    },
  };
}
// endregion Redis
