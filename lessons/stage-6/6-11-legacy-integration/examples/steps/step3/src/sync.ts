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

// #region checkpoint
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
// #endregion checkpoint

// #region transaction
/** 一起成功或一起撤销 */
function inTransaction(db: DatabaseSync, work: () => void): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    work();
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
// #endregion transaction

// #region save-page
/** 这一页的数据和「下一页从哪开始」写在同一个事务里 */
function savePage(db: DatabaseSync, run: Run, lines: string[]): void {
  const insert = db.prepare(
    `INSERT OR REPLACE INTO source_row
       (run_id, source_id, page, line, raw, reason, city, grade,
        nightly_limit_minor, effective_from, effective_to, maintainer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const page = run.nextPage;
  inTransaction(db, () => {
    for (const [index, raw] of lines.entries()) {
      const line = index + 1;
      const parsed = parseRow(raw);
      // 连序号都没有的行，用位置当编号，免得互相覆盖
      const id = parsed.ok ? parsed.row.sourceId : parsed.sourceId || `第${page}页第${line}行`;
      if (parsed.ok) {
        const { city, grade, nightlyLimitMinor, effectiveFrom, effectiveTo, maintainer } =
          parsed.row;
        const values = [city, grade, nightlyLimitMinor, effectiveFrom, effectiveTo, maintainer];
        insert.run(run.id, id, page, line, raw, null, ...values);
      } else {
        const { reason, city, grade } = parsed;
        insert.run(run.id, id, page, line, raw, reason, city, grade, null, null, null, null);
      }
    }
    db.prepare('UPDATE sync_run SET next_page = ? WHERE id = ?').run(page + 1, run.id);
  });
}
// #endregion save-page

// #region pull
function countRows(db: DatabaseSync, run: Run): number {
  const row = db.prepare('SELECT count(*) AS n FROM source_row WHERE run_id = ?').get(run.id);
  return Number(row?.n);
}

/** 把一批取完。途中发现源数据变了就放弃这一批，返回 undefined */
async function pullRun(
  client: LegacyClient,
  db: DatabaseSync,
  now: () => number,
): Promise<Run | undefined> {
  let run = resumableRun(db, now());
  for (;;) {
    const { total, lines } = await client.fetchPage(run?.nextPage ?? 1);
    run ??= beginRun(db, total, now());
    if (total !== run.total) break;
    savePage(db, run, lines);
    run.nextPage += 1;
    if (countRows(db, run) >= total) return run;
    // 没有下一页了，行数还不够：有行在翻页途中挪了位置
    if (lines.length === 0) break;
  }
  discardRun(db, run);
  return undefined;
}
// #endregion pull

// #region publish
/** 同一城市、职级、生效日期出现多行时，猜不出哪行对，全部隔离 */
function quarantineConflicts(db: DatabaseSync, run: Run): void {
  db.prepare(
    `UPDATE source_row SET reason = '同一城市、职级、生效日期有多行'
     WHERE run_id = ?1 AND reason IS NULL AND (city, grade, effective_from) IN (
       SELECT city, grade, effective_from FROM source_row
       WHERE run_id = ?1 AND reason IS NULL
       GROUP BY city, grade, effective_from HAVING count(*) > 1)`,
  ).run(run.id);
}

/** 标记取完的这一刻，查询方才看到新的一批；更早的批次一起删掉 */
function publish(db: DatabaseSync, run: Run, now: number): SyncReport {
  inTransaction(db, () => {
    quarantineConflicts(db, run);
    db.prepare('UPDATE sync_run SET finished_at = ? WHERE id = ?').run(now, run.id);
    db.prepare('DELETE FROM sync_run WHERE id < ?').run(run.id);
  });
  const row = db
    .prepare('SELECT count(reason) AS bad FROM source_row WHERE run_id = ?')
    .get(run.id);
  const quarantined = Number(row?.bad);
  return { total: run.total, accepted: run.total - quarantined, quarantined };
}
// #endregion publish

// #region sync
export async function syncStandards(
  client: LegacyClient,
  db: DatabaseSync,
  now: () => number = Date.now,
): Promise<SyncReport> {
  for (let restarts = 0; restarts <= MAX_RESTARTS; restarts += 1) {
    const run = await pullRun(client, db, now);
    if (run) return publish(db, run, now());
  }
  throw new Error(`翻页期间源数据一直在变，重取了 ${MAX_RESTARTS} 次都没有取完整`);
}
// #endregion sync
