import type { DatabaseSync } from 'node:sqlite';
import { parseRow } from './rows.ts';
import type { LegacyClient, ParsedRow } from './types.ts';

export interface SyncReport {
  total: number;
  accepted: number;
  quarantined: number;
}

const HOUR = 3_600_000;

class SourceMoved extends Error {}

/** 从某一页开始一页页取，总行数变了就停下 */
async function* pagesFrom(client: LegacyClient, start: number, known?: number) {
  let total = known;
  for (let page = start; ; page += 1) {
    const result = await client.fetchPage(page);
    total ??= result.total;
    if (result.total !== total) throw new SourceMoved();
    yield { page, total, lines: result.lines };
    if (result.lines.length === 0) return;
  }
}

function upsertPage(db: DatabaseSync, runId: number, page: number, lines: string[]) {
  const parsed = lines.map((raw, index) => ({ raw, line: index + 1, result: parseRow(raw) }));
  const field = (result: ParsedRow, name: 'city' | 'grade') =>
    result.ok ? result.row[name] : result[name];
  db.exec('BEGIN');
  try {
    for (const { raw, line, result } of parsed) {
      const row = result.ok ? result.row : undefined;
      const sourceId = result.ok ? result.row.sourceId : result.sourceId || `${page}-${line}`;
      db.prepare(
        `INSERT INTO source_row VALUES (:run, :id, :page, :line, :raw, :reason, :city, :grade,
           :amount, :from, :to, :maintainer)
         ON CONFLICT (run_id, source_id) DO UPDATE SET page = excluded.page, line = excluded.line`,
      ).run({
        run: runId,
        id: sourceId,
        page,
        line,
        raw,
        reason: result.ok ? null : result.reason,
        city: field(result, 'city'),
        grade: field(result, 'grade'),
        amount: row?.nightlyLimitMinor ?? null,
        from: row?.effectiveFrom ?? null,
        to: row?.effectiveTo ?? null,
        maintainer: row?.maintainer ?? null,
      });
    }
    db.prepare('UPDATE sync_run SET next_page = ? WHERE id = ?').run(page + 1, runId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** 在 JS 里分组找打架的行，不用 SQL */
function markConflicts(db: DatabaseSync, runId: number) {
  const rows = db
    .prepare('SELECT * FROM source_row WHERE run_id = ? AND reason IS NULL')
    .all(runId);
  const groups = Map.groupBy(rows, (row) =>
    JSON.stringify([row['city'], row['grade'], row['effective_from']]),
  );
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ids = group.map((row) => String(row['source_id']));
    for (const id of ids) {
      db.prepare('UPDATE source_row SET reason = ? WHERE run_id = ? AND source_id = ?').run(
        `和 ${ids.filter((other) => other !== id).join('、')} 重复`,
        runId,
        id,
      );
    }
  }
}

async function attempt(client: LegacyClient, db: DatabaseSync, now: () => number) {
  const open = db.prepare('SELECT * FROM sync_run WHERE finished_at IS NULL').get();
  const fresh = open && now() - Number(open['started_at']) < HOUR;
  if (open && !fresh) db.prepare('DELETE FROM sync_run WHERE id = ?').run(Number(open['id']));
  let id = fresh ? Number(open['id']) : 0;
  const start = fresh ? Number(open['next_page']) : 1;
  const known = fresh ? Number(open['total']) : undefined;

  let expected = 0;
  for await (const { page, total, lines } of pagesFrom(client, start, known)) {
    expected = total;
    if (!id) {
      const insert = db.prepare('INSERT INTO sync_run (total, started_at) VALUES (?, ?)');
      id = Number(insert.run(total, now()).lastInsertRowid);
    }
    upsertPage(db, id, page, lines);
    const saved = db.prepare('SELECT count(*) AS n FROM source_row WHERE run_id = ?').get(id);
    if (Number(saved?.['n']) === total) return { id, total };
  }
  throw new SourceMoved(`应有 ${expected} 行`);
}

export async function syncStandards(
  client: LegacyClient,
  db: DatabaseSync,
  now: () => number = Date.now,
): Promise<SyncReport> {
  for (let left = 5; left > 0; left -= 1) {
    try {
      const { id, total } = await attempt(client, db, now);
      db.exec('BEGIN');
      markConflicts(db, id);
      db.prepare('UPDATE sync_run SET finished_at = ? WHERE id = ?').run(now(), id);
      db.exec('COMMIT');
      const bad = db
        .prepare('SELECT count(*) AS n FROM source_row WHERE run_id = ? AND reason IS NOT NULL')
        .get(id);
      const quarantined = Number(bad?.['n']);
      return { total, accepted: total - quarantined, quarantined };
    } catch (error) {
      if (!(error instanceof SourceMoved)) throw error;
      db.exec('DELETE FROM sync_run WHERE finished_at IS NULL');
    }
  }
  throw new Error('源数据一直在变');
}
