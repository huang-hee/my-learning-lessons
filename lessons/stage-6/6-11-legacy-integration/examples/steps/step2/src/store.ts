import { DatabaseSync } from 'node:sqlite';
import type { LodgingStandard } from './types.ts';

// #region schema
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS sync_run (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    total INTEGER NOT NULL,
    next_page INTEGER NOT NULL DEFAULT 1,
    started_at INTEGER NOT NULL,
    finished_at INTEGER              -- NULL 表示这一批还没取完
  ) STRICT;

  CREATE TABLE IF NOT EXISTS source_row (
    run_id INTEGER NOT NULL REFERENCES sync_run (id) ON DELETE CASCADE,
    source_id TEXT NOT NULL,
    page INTEGER NOT NULL,
    line INTEGER NOT NULL,
    raw TEXT NOT NULL,
    reason TEXT,                     -- 有原因的就是隔离行
    city TEXT,
    grade TEXT,
    nightly_limit_minor INTEGER,
    effective_from TEXT,
    effective_to TEXT,
    maintainer TEXT,
    PRIMARY KEY (run_id, source_id)
  ) STRICT;

  -- 查询方只看这两个视图：最近一批取完的数据
  CREATE VIEW IF NOT EXISTS current_standard AS
    SELECT * FROM source_row WHERE reason IS NULL
      AND run_id = (SELECT max(id) FROM sync_run WHERE finished_at IS NOT NULL);
  CREATE VIEW IF NOT EXISTS current_quarantine AS
    SELECT * FROM source_row WHERE reason IS NOT NULL
      AND run_id = (SELECT max(id) FROM sync_run WHERE finished_at IS NOT NULL);
`;
// #endregion schema

/** 同步程序用：可以读写，第一次打开时建表 */
export function openStore(path: string): DatabaseSync {
  // timeout：查询方正好在读时，等它最多 2 秒，默认是 0，会立刻报 database is locked
  const db = new DatabaseSync(path, { timeout: 2000 });
  db.exec(SCHEMA);
  return db;
}

export interface QuarantinedRow {
  sourceId: string;
  page: number;
  line: number;
  reason: string;
  raw: string;
}

/** 最近一批取完的时刻，毫秒；从来没有取完过时是 undefined */
export function lastSyncedAt(db: DatabaseSync): number | undefined {
  const row = db.prepare('SELECT max(finished_at) AS at FROM sync_run').get();
  return typeof row?.at === 'number' ? row.at : undefined;
}

export function listStandards(db: DatabaseSync): LodgingStandard[] {
  const rows = db
    .prepare(
      `SELECT source_id AS sourceId, city, grade, nightly_limit_minor AS nightlyLimitMinor,
              effective_from AS effectiveFrom, effective_to AS effectiveTo, maintainer
       FROM current_standard ORDER BY source_id`,
    )
    .all();
  // node:sqlite 返回的行没有原型，展开成普通对象
  return rows.map((row) => ({ ...row }) as unknown as LodgingStandard);
}

export function listQuarantine(db: DatabaseSync): QuarantinedRow[] {
  const rows = db
    .prepare(
      `SELECT source_id AS sourceId, page, line, reason, raw
       FROM current_quarantine ORDER BY page, line`,
    )
    .all();
  return rows.map((row) => ({ ...row }) as unknown as QuarantinedRow);
}
