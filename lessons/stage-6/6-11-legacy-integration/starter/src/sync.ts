import type { DatabaseSync } from 'node:sqlite';
import { parseRow } from './rows.ts';
import type { LegacyClient } from './types.ts';

export interface SyncReport {
  total: number;
  accepted: number;
  quarantined: number;
}

/** 正在取的一批 */
interface Run {
  id: number;
  total: number;
  nextPage: number;
}

const MAX_RESTARTS = 3;

/** 断点放久了，前后两半就不是同一时期的数据 */
const CHECKPOINT_TTL_MS = 60 * 60_000;

/** 上次没取完的那一批；没有、或者放太久了，返回 undefined */
function resumableRun(db: DatabaseSync, now: number): Run | undefined {
  db.prepare('DELETE FROM sync_run WHERE finished_at IS NULL AND started_at <= ?').run(
    now - CHECKPOINT_TTL_MS,
  );
  const row = db
    .prepare('SELECT id, total, next_page AS nextPage FROM sync_run WHERE finished_at IS NULL')
    .get();
  return row && ({ ...row } as unknown as Run);
}

function beginRun(db: DatabaseSync, total: number, now: number): Run {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO sync_run (total, started_at) VALUES (?, ?)')
    .run(total, now);
  return { id: Number(lastInsertRowid), total, nextPage: 1 };
}

function discardRun(db: DatabaseSync, run: Run): void {
  db.prepare('DELETE FROM sync_run WHERE id = ?').run(run.id);
}

/** 这一批已经存了几行 */
function countRows(db: DatabaseSync, run: Run): number {
  const row = db.prepare('SELECT count(*) AS n FROM source_row WHERE run_id = ?').get(run.id);
  return Number(row?.n);
}

export function syncStandards(
  client: LegacyClient,
  db: DatabaseSync,
  now: () => number = Date.now,
): Promise<SyncReport> {
  void [client, db, now, parseRow, MAX_RESTARTS];
  void [resumableRun, beginRun, discardRun, countRows];
  return Promise.reject(new Error('还没有写同步'));
}
