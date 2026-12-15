/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import { todo } from '../todo.ts';

export type MessageRole = 'user' | 'assistant' | 'tool';

export interface Message {
  id: string;
  sessionId: string;
  runId: string;
  role: MessageRole;
  content: string;
  toolCallId: string | null;
  toolName: string | null;
  createdAt: string;
}

export type NewMessage = Omit<Message, 'toolCallId' | 'toolName'> & {
  toolCallId?: string;
  toolName?: string;
};

// 第 1 步 存储：会话消息的读写

/** 消息在会话内按写入顺序排列。 */
export function insertMessage(db: Database, message: NewMessage): void {
  todo(1, '实现 store/messages.ts 的 insertMessage');
}

export function listMessages(db: Database, sessionId: string): Message[] {
  return todo(1, '实现 store/messages.ts 的 listMessages');
}
