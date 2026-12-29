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

type Claim = { service: string; as: 'owner' | 'replica' };

/** 把归属表翻过来：以数据为键，一次放好归属方和副本 */
function claimsByFact(rows: readonly ContextRow[]): Map<string, Claim[]> {
  const claims = rows.flatMap(({ id, owns, replicas }) => [
    ...owns.map((fact) => ({ fact, service: id, as: 'owner' as const })),
    ...replicas.map((fact) => ({ fact, service: id, as: 'replica' as const })),
  ]);
  return Map.groupBy(claims, ({ fact }) => fact);
}

export function checkMap(rows: readonly ContextRow[]): MapProblem[] {
  return [...claimsByFact(rows)].flatMap(([fact, claims]): MapProblem[] => {
    const owners = claims.filter((claim) => claim.as === 'owner');
    if (owners.length === 1) return [];
    const services = (owners.length === 0 ? claims : owners).map((claim) => claim.service);
    return [{ fact, services, kind: owners.length === 0 ? 'no_owner' : 'many_owners' }];
  });
}

export function checkWrites(
  rows: readonly ContextRow[],
  writes: readonly WriteOp[],
): WriteProblem[] {
  const table = claimsByFact(rows);
  const judge = ({ service, fact, sync }: WriteOp): Pick<WriteProblem, 'kind' | 'owner'> | null => {
    const claims = table.get(fact) ?? [];
    const owner = claims.find((claim) => claim.as === 'owner')?.service;
    if (owner === undefined) return { kind: 'no_owner', owner: null };
    switch (claims.find((claim) => claim.service === service)?.as) {
      case 'owner':
        return null;
      case 'replica':
        return sync ? null : { kind: 'replica_changed', owner };
      default:
        return { kind: 'not_owner', owner };
    }
  };
  return writes.flatMap((op) => {
    const verdict = judge(op);
    return verdict === null
      ? []
      : [{ ...verdict, fact: op.fact, service: op.service, runId: op.runId }];
  });
}

// region progress-types
export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface RunProgress {
  status: RunStatus;
  /** 归属方给事件编的号，从 1 开始，越大越新 */
  lastSeq: number;
}
// endregion progress-types

export function applyProgress(current: RunProgress, update: RunProgress): RunProgress {
  switch (current.status) {
    case 'completed':
    case 'failed':
    case 'cancelled':
      return { ...current };
    default:
      return update.lastSeq > current.lastSeq ? { ...update } : { ...current };
  }
}
