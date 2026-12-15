import type { Database } from '../db/database.ts';
import { text, type Row } from '../db/rows.ts';

export interface Session {
  id: string;
  owner: string;
  createdAt: string;
}

// region 会话
export function insertSession(db: Database, session: Session): void {
  db.prepare('INSERT INTO sessions (id, owner, created_at) VALUES (?, ?, ?)').run(
    session.id,
    session.owner,
    session.createdAt,
  );
}

/** 按 id 和归属一起查：别人的会话和不存在的会话对调用方来说没有区别。 */
export function findSession(db: Database, id: string, owner: string): Session | undefined {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ? AND owner = ?').get(id, owner);
  return row === undefined ? undefined : toSession(row);
}
// endregion 会话

function toSession(row: Row): Session {
  return { id: text(row, 'id'), owner: text(row, 'owner'), createdAt: text(row, 'created_at') };
}
