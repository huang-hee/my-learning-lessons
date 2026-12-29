// 另一种写法：先查再改，每一步一条简单的 SQL；失败后的等待时间带抖动
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './store.ts';

export const LEASE_MS = 60_000;
export const MAX_ATTEMPTS = 4;
export const BASE_DELAY_MS = 10_000;

export type Delivery = { source: string; eventId: string; body: string };
export type Job = Delivery & { attempts: number; token: string };
export type ReviewTask = { policyId: string; version: number; affected: string[] };

type Row = {
  id: number;
  source: string;
  event_id: string;
  body: string;
  status: string;
  attempts: number;
  token: string | null;
};

export function accept(db: DatabaseSync, delivery: Delivery, now: number) {
  return transaction(db, (): 'accepted' | 'duplicate' => {
    const known = db
      .prepare('select count(*) as count from inbox where source = ? and event_id = ?')
      .get(delivery.source, delivery.eventId);
    if (known?.['count'] !== 0) return 'duplicate';
    db.prepare(
      `insert into inbox (source, event_id, body, status, attempts, run_at, received_at)
       values (:source, :eventId, :body, 'pending', 0, :now, :now)`,
    ).run({ ...delivery, now });
    return 'accepted';
  });
}

export function claim(db: DatabaseSync, now: number): Job | null {
  return transaction(db, () => {
    const rows = db
      .prepare(
        `select rowid as id, * from inbox
         where (status = 'processing' and lease_until <= :now)
            or (status = 'pending' and run_at <= :now)
         order by received_at, rowid`,
      )
      .all({ now }) as Row[];
    for (const row of rows) {
      if (row.attempts >= MAX_ATTEMPTS) {
        db.prepare(`update inbox set status = 'dead', error = '次数用完' where rowid = ?`).run(
          row.id,
        );
        continue;
      }
      const token = randomBytes(16).toString('hex');
      const attempts = row.attempts + 1;
      db.prepare(
        `update inbox set status = 'processing', attempts = ?, token = ?, lease_until = ?
         where rowid = ?`,
      ).run(attempts, token, now + LEASE_MS, row.id);
      return { source: row.source, eventId: row.event_id, body: row.body, attempts, token };
    }
    return null;
  });
}

/** 这一件现在是不是还归 job 处理 */
function owned(db: DatabaseSync, job: Job) {
  const row = db
    .prepare('select status, token from inbox where source = ? and event_id = ?')
    .get(job.source, job.eventId);
  return row?.['status'] === 'processing' && row['token'] === job.token;
}

export function complete(db: DatabaseSync, job: Job, task: ReviewTask, now: number) {
  return transaction(db, (): 'done' | 'stale' | 'lost' => {
    if (!owned(db, job)) return 'lost';
    const latest = db
      .prepare(
        'select max(version) as version from review_tasks where source = ? and policy_id = ?',
      )
      .get(job.source, task.policyId)?.['version'];
    const fresh = typeof latest !== 'number' || latest < task.version;
    if (fresh) {
      db.prepare(
        `insert into review_tasks (source, event_id, policy_id, version, affected, created_at)
         values (?, ?, ?, ?, ?, ?)`,
      ).run(
        job.source,
        job.eventId,
        task.policyId,
        task.version,
        JSON.stringify(task.affected),
        now,
      );
    }
    db.prepare(
      `update inbox set status = 'done', finished_at = ? where source = ? and event_id = ?`,
    ).run(now, job.source, job.eventId);
    return fresh ? 'done' : 'stale';
  });
}

export function fail(db: DatabaseSync, job: Job, reason: string, now: number) {
  return transaction(db, (): 'retry' | 'dead' | 'lost' => {
    if (!owned(db, job)) return 'lost';
    const last = job.attempts === MAX_ATTEMPTS;
    const wait = BASE_DELAY_MS * 2 ** (job.attempts - 1) * (1 + Math.random() * 0.5);
    db.prepare(
      'update inbox set status = ?, run_at = ?, error = ? where source = ? and event_id = ?',
    ).run(last ? 'dead' : 'pending', now + Math.floor(wait), reason, job.source, job.eventId);
    return last ? 'dead' : 'retry';
  });
}
