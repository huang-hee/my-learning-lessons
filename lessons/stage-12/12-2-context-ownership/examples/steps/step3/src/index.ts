// region types
/** 归属表的一行：一个上下文拥有哪些数据，手里还存着谁的副本 */
export interface ContextRow {
  id: string;
  /** 只有它能改的数据 */
  owns: string[];
  /** 归属方在别处，这里照着存一份，只为了读得快或者离线能看 */
  replicas: string[];
}

/** 一次落库：哪个服务、写了哪份数据、为了哪次运行 */
export interface WriteOp {
  service: string;
  fact: string;
  runId: string;
  /** true 表示原样存下归属方发来的内容；false 表示自己决定改成什么 */
  sync: boolean;
}

export interface MapProblem {
  kind: 'many_owners' | 'no_owner';
  fact: string;
  /** 争着拥有它的服务；没有归属方时是存着副本的服务 */
  services: string[];
}

export interface WriteProblem {
  kind: 'no_owner' | 'not_owner' | 'replica_changed';
  fact: string;
  service: string;
  /** 本该由谁写；没有归属方时是 null */
  owner: string | null;
  runId: string;
}
// endregion types

// region check-map
/** 每份数据由哪些服务拥有。正常情况每个数组里只有一个 */
function ownersByFact(rows: readonly ContextRow[]): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const { id, owns } of rows) {
    for (const fact of owns) owners.set(fact, [...(owners.get(fact) ?? []), id]);
  }
  return owners;
}

/** 只看归属表本身：有没有两个归属方，有没有只剩副本、找不到归属方的数据 */
export function checkMap(rows: readonly ContextRow[]): MapProblem[] {
  const owners = ownersByFact(rows);
  const problems: MapProblem[] = [];
  for (const [fact, services] of owners) {
    if (services.length > 1) problems.push({ kind: 'many_owners', fact, services });
  }
  for (const fact of new Set(rows.flatMap((row) => row.replicas))) {
    if (owners.has(fact)) continue;
    const holders = rows.filter((row) => row.replicas.includes(fact)).map((row) => row.id);
    problems.push({ kind: 'no_owner', fact, services: holders });
  }
  return problems;
}
// endregion check-map

// region check-writes
/** 拿归属表对照实际发生的写入，挑出不该由这个服务写的 */
export function checkWrites(
  rows: readonly ContextRow[],
  writes: readonly WriteOp[],
): WriteProblem[] {
  const owners = ownersByFact(rows);
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const problems: WriteProblem[] = [];
  for (const { service, fact, runId, sync } of writes) {
    const owner = owners.get(fact)?.[0] ?? null;
    if (owner === null) {
      problems.push({ kind: 'no_owner', fact, service, owner, runId });
    } else if (service !== owner) {
      const hasReplica = rowById.get(service)?.replicas.includes(fact) ?? false;
      if (!hasReplica) problems.push({ kind: 'not_owner', fact, service, owner, runId });
      else if (!sync) problems.push({ kind: 'replica_changed', fact, service, owner, runId });
    }
  }
  return problems;
}
// endregion check-writes

// region progress-types
export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface RunProgress {
  status: RunStatus;
  /** 归属方给事件编的号，从 1 开始，越大越新 */
  lastSeq: number;
}
// endregion progress-types

// region apply-progress
const FINISHED: ReadonlySet<RunStatus> = new Set(['completed', 'failed', 'cancelled']);

/** 副本收到归属方的进度：该采用就返回新的，不该采用就返回原来的 */
export function applyProgress(current: RunProgress, update: RunProgress): RunProgress {
  if (FINISHED.has(current.status)) return current;
  if (update.lastSeq < current.lastSeq) return current;
  return update;
}
// endregion apply-progress
