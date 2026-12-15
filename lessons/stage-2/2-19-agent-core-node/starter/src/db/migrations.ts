/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from './database.ts';

/*
 * 第 1 步 存储：建表
 *
 * 用一个数组按版本存放建表 SQL，第 1 版建 sessions、runs、events、messages、tool_calls、notes 六张表。
 * migrate 读取 PRAGMA user_version，只执行还没执行过的版本，执行完把 user_version 更新为新版本号；
 * 建表和更新版本号要在同一个事务里（db/database.ts 的 transaction）。
 *
 * 表结构由你设计，要能支撑后面每一步：按归属查询、事件按序号续传、幂等键唯一、会话内消息有序。
 */
export function migrate(db: Database): void {
  // 还没有建表时什么都不做，服务仍能启动，/healthz 可用
}
