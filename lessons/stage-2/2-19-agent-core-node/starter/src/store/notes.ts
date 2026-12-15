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
