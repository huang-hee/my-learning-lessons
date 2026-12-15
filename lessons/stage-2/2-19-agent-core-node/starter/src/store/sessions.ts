/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import { todo } from '../todo.ts';

export interface Session {
  id: string;
  owner: string;
  createdAt: string;
}

// 第 1 步 存储：会话的读写。owner 是调用方身份（API Key 的哈希）。

export function insertSession(db: Database, session: Session): void {
  todo(1, '实现 store/sessions.ts 的 insertSession');
}

/** 按 id 和归属一起查：别人的会话和不存在的会话对调用方来说没有区别。 */
export function findSession(db: Database, id: string, owner: string): Session | undefined {
  return todo(1, '实现 store/sessions.ts 的 findSession');
}
