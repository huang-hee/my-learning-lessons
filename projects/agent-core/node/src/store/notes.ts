import type { Database } from '../db/database.ts';
import { text, type Row } from '../db/rows.ts';

export interface Note {
  id: string;
  owner: string;
  runId: string;
  title: string;
  content: string;
  createdAt: string;
}

// region 笔记
export function insertNote(db: Database, note: Note): void {
  db.prepare(
    'INSERT INTO notes (id, owner, run_id, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(note.id, note.owner, note.runId, note.title, note.content, note.createdAt);
}

/** 按 id 和归属一起查：别人的笔记和不存在的笔记对调用方来说没有区别。 */
export function findNote(db: Database, id: string, owner: string): Note | undefined {
  const row = db.prepare('SELECT * FROM notes WHERE id = ? AND owner = ?').get(id, owner);
  return row === undefined ? undefined : toNote(row);
}

/**
 * 某个调用方的笔记，按写入顺序。rowid 随写入递增（笔记只增不删），
 * 不按 created_at 排序：同一毫秒写入的几条分不出先后。
 */
export function listNotes(
  db: Database,
  owner: string,
  { after, limit }: { after: string | null; limit: number },
): Note[] {
  return db
    .prepare(
      `SELECT * FROM notes
       WHERE owner = ? AND rowid > COALESCE((SELECT rowid FROM notes WHERE id = ?), 0)
       ORDER BY rowid LIMIT ?`,
    )
    .all(owner, after, limit)
    .map(toNote);
}
// endregion 笔记

function toNote(row: Row): Note {
  return {
    id: text(row, 'id'),
    owner: text(row, 'owner'),
    runId: text(row, 'run_id'),
    title: text(row, 'title'),
    content: text(row, 'content'),
    createdAt: text(row, 'created_at'),
  };
}
