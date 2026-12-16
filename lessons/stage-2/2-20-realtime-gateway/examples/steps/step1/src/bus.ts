/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
// 实例之间的消息总线：多实例时用 Redis 发布订阅转发会话通知和在线人数，单实例时什么都不做。规格 8.1、8.2。
// 发布订阅最多投递一次，丢了的通知由 session-hub.ts 回上游按序号补，这里不保证送达。
import type { Logger } from './logger.ts';
import { createRedis, type AppRedis } from './redis.ts';
import { todo } from './todo.ts';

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

/**
 * 第 7 步：用 Redis 发布订阅实现总线（规格 8.1、8.2）。
 * - 两条连接：commands（发布、票据）和 subscriber（只收消息），都用 createRedis 创建
 * - 频道名 `${prefix}session:<会话 id>`，消息是 BusMessage 的 JSON 文本
 * - subscriber 断线期间订阅失败的频道，重连后补上；然后调用 onReconnect，让会话回上游补齐
 * - connected()：两条连接都连着才算
 */
export function createRedisBus(
  url: string,
  prefix: string,
  log: Logger,
  onReconnect: () => void,
): RedisBus {
  return todo(7, '实现 bus.ts 的 createRedisBus');
}
// endregion Redis
