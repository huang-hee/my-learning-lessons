import type { DatabaseSync } from 'node:sqlite';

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

/** 领一件可以处理的，记下新的领取编号和租约；没有就返回 null */
export const claim: (db: DatabaseSync, now: number) => Job | null = () => null;

/** 标记完成并新增核对任务；已有更新的版本返回 stale，已经不归自己处理返回 lost */
export const complete: (
  db: DatabaseSync,
  job: Job,
  task: ReviewTask,
  now: number,
) => 'done' | 'stale' | 'lost' = () => 'lost';

/** 记下失败：还有次数就等一阵再试，用完了进死信 */
export const fail: (
  db: DatabaseSync,
  job: Job,
  reason: string,
  now: number,
) => 'retry' | 'dead' | 'lost' = () => 'lost';
