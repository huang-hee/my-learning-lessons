// #region inbox-imports
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './store.ts';
// #endregion inbox-imports

// #region inbox-types
export const LEASE_MS = 60_000;
export const MAX_ATTEMPTS = 4;
export const BASE_DELAY_MS = 10_000;

export type Delivery = { source: string; eventId: string; body: string };
/** 领到的一件：token 证明「现在归我处理」 */
export type Job = Delivery & { attempts: number; token: string };
export type ReviewTask = { policyId: string; version: number; affected: string[] };
// #endregion inbox-types

// #region accept
export function accept(
  db: DatabaseSync,
  { source, eventId, body }: Delivery,
  now: number,
): 'accepted' | 'duplicate' {
  const { changes } = db
    .prepare(
      `insert into inbox (source, event_id, body, run_at, received_at) values (?, ?, ?, ?, ?)
       on conflict (source, event_id) do nothing`,
    )
    .run(source, eventId, body, now, now);
  return changes === 1 ? 'accepted' : 'duplicate';
}
// #endregion accept

// #region claim
export function claim(db: DatabaseSync, now: number): Job | null {
  return transaction(db, () => {
    // 次数用完、租约又到期：每次都没能走到 fail，多半是它把进程弄崩了
    db.prepare(
      `update inbox set status = 'dead', token = null, lease_until = null,
              error = '处理中断，次数用完'
       where status = 'processing' and lease_until <= ? and attempts >= ?`,
    ).run(now, MAX_ATTEMPTS);

    const row = db
      .prepare(
        `update inbox set status = 'processing', attempts = attempts + 1, token = ?, lease_until = ?
         where rowid = (
           select rowid from inbox
           where (status = 'pending' and run_at <= ?) or (status = 'processing' and lease_until <= ?)
           order by run_at, rowid limit 1
         )
         returning source, event_id as eventId, body, attempts, token`,
      )
      .get(randomUUID(), now + LEASE_MS, now, now);
    return (row as Job | undefined) ?? null;
  });
}
// #endregion claim

// #region complete
export function complete(
  db: DatabaseSync,
  job: Job,
  task: ReviewTask,
  now: number,
): 'done' | 'stale' | 'lost' {
  return transaction(db, () => {
    const { changes } = db
      .prepare(
        `update inbox set status = 'done', token = null, lease_until = null, finished_at = ?
         where source = ? and event_id = ? and token = ?`,
      )
      .run(now, job.source, job.eventId, job.token);
    if (changes === 0) return 'lost';

    const newer = db
      .prepare(`select 1 from review_tasks where source = ? and policy_id = ? and version >= ?`)
      .get(job.source, task.policyId, task.version);
    if (newer) return 'stale';

    db.prepare(
      `insert into review_tasks (source, event_id, policy_id, version, affected, created_at)
       values (?, ?, ?, ?, ?, ?)`,
    ).run(job.source, job.eventId, task.policyId, task.version, JSON.stringify(task.affected), now);
    return 'done';
  });
}
// #endregion complete

// #region fail
export function fail(
  db: DatabaseSync,
  job: Job,
  reason: string,
  now: number,
): 'retry' | 'dead' | 'lost' {
  const status = job.attempts >= MAX_ATTEMPTS ? 'dead' : 'pending';
  const runAt = now + BASE_DELAY_MS * 2 ** (job.attempts - 1);
  const { changes } = db
    .prepare(
      `update inbox set status = ?, run_at = ?, error = ?, token = null, lease_until = null
       where source = ? and event_id = ? and token = ?`,
    )
    .run(status, runAt, reason, job.source, job.eventId, job.token);
  if (changes === 0) return 'lost';
  return status === 'dead' ? 'dead' : 'retry';
}
// #endregion fail
