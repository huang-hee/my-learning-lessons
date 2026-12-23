/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import { todo } from '../todo.ts';

export interface Note {
  id: string;
  owner: string;
  runId: string;
  title: string;
  content: string;
  createdAt: string;
}

// 第 1 步 存储：save_note 工具保存的笔记

export function insertNote(db: Database, note: Note): void {
  todo(1, '实现 store/notes.ts 的 insertNote');
}

/** 按 id 和归属一起查：别人的笔记和不存在的笔记对调用方来说没有区别。 */
export function findNote(db: Database, id: string, owner: string): Note | undefined {
  return todo(1, '实现 store/notes.ts 的 findNote');
}

/**
 * 某个调用方的笔记，按写入顺序取 after 之后的 limit 条；after 为 null 时从头开始。
 * 不能只按 created_at 排序：同一毫秒写入的几条分不出先后。
 */
export function listNotes(
  db: Database,
  owner: string,
  { after, limit }: { after: string | null; limit: number },
): Note[] {
  return todo(1, '实现 store/notes.ts 的 listNotes');
}
