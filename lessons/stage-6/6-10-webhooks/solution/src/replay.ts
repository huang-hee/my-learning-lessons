// 现成的文件：人工重放一件死信
import type { DatabaseSync } from 'node:sqlite';

// #region replay
export function replay(db: DatabaseSync, source: string, eventId: string, now: number): boolean {
  const { changes } = db
    .prepare(
      `update inbox set status = 'pending', attempts = 0, run_at = ?
       where source = ? and event_id = ? and status = 'dead'`,
    )
    .run(now, source, eventId);
  return changes === 1;
}
// #endregion replay
