// region imports
import { decide, judge } from './decide.ts';
import type { DrillEvent, DrillPlan, DrillRecord, Phase, Verdict } from './types.ts';
// endregion imports

// region table
/** 每个阶段接受哪些事件。图 3 就是这张表 */
const ALLOWED: Record<Phase, readonly DrillEvent['kind'][]> = {
  planned: ['publish'],
  released: ['publish', 'window', 'fault', 'rollback'],
  degraded: ['window', 'rollback'],
  rolled_back: ['window', 'recover'],
  recovered: ['close'],
  closed: [],
};

/** 事件发生以后进入哪个阶段，窗口不改变阶段 */
const NEXT: Record<Exclude<DrillEvent['kind'], 'window'>, Phase> = {
  publish: 'released',
  fault: 'degraded',
  rollback: 'rolled_back',
  recover: 'recovered',
  close: 'closed',
};
// endregion table

export function startRecord(
  plan: Pick<DrillPlan, 'id' | 'owner' | 'stable' | 'candidate' | 'policy'>,
): DrillRecord {
  const { id, owner, stable, candidate, policy } = plan;
  return { id, owner, stable, candidate, policy, phase: 'planned', events: [] };
}

// region healing
/** 回滚以后，旧版本的窗口各是什么结论 */
function verdictsAfterRollback(record: DrillRecord): Verdict[] {
  const at = record.events.findLastIndex((event) => event.kind === 'rollback');
  const rolledBackAt = record.events[at]?.at ?? Infinity;
  return record.events
    .slice(at + 1)
    .flatMap((event) =>
      event.kind === 'window' &&
      event.stats.version === record.stable &&
      event.stats.from >= rolledBackAt
        ? [event.verdict]
        : [],
    );
}

// endregion healing

// region append
/** 记一个事件，返回新的记录。不合规则就抛错，原来的记录不变 */
export function append(record: DrillRecord, event: DrillEvent): DrillRecord {
  if (!ALLOWED[record.phase].includes(event.kind)) {
    throw new Error(`${record.phase} 阶段不能记 ${event.kind}`);
  }
  const { stable, candidate } = record;
  const last = record.events.at(-1);
  if (last !== undefined && event.at < last.at) {
    throw new Error(`${event.kind} 的时间早于上一个事件 ${last.kind}`);
  }
  if (event.kind === 'window' && event.verdict !== judge(event.stats, record.policy)) {
    throw new Error(`窗口的结论 ${event.verdict} 和它的数字对不上`);
  }
  if (event.kind === 'window') {
    const { requests, failures, errorRate } = event.stats;
    const real = requests === 0 ? 0 : failures / requests;
    if (Math.abs((errorRate ?? 0) - real) > 1e-9) throw new Error('窗口的失败率和失败数对不上');
  }
  if ((event.kind === 'publish' || event.kind === 'fault') && event.version !== candidate) {
    throw new Error(`${event.kind} 的对象只能是 ${candidate}`);
  }
  if (event.kind === 'rollback' && (event.from !== candidate || event.to !== stable)) {
    throw new Error(`只能从 ${candidate} 回滚到 ${stable}`);
  }
  if (
    event.kind === 'recover' &&
    decide(verdictsAfterRollback(record), record.policy) !== 'promote'
  ) {
    throw new Error(`回滚后还没有连续 ${record.policy.okWindows} 个达标的窗口`);
  }
  return {
    ...record,
    phase: event.kind === 'window' ? record.phase : NEXT[event.kind],
    events: [...record.events, event],
  };
}
// endregion append

// region audit
/** 从头重放一份记录，返回发现的问题。空数组表示证据齐全 */
export function audit(record: DrillRecord): string[] {
  const problems: string[] = [];
  let replayed = startRecord(record);
  for (const [index, event] of record.events.entries()) {
    try {
      replayed = append(replayed, event);
    } catch (error) {
      problems.push(`第 ${index + 1} 个事件：${(error as Error).message}`);
    }
  }
  const fault = record.events.findIndex((event) => event.kind === 'fault');
  const rollback = record.events.findIndex((event) => event.kind === 'rollback');
  // 注入故障以前碰巧超标的、旧版本超标的，都不算发现了故障
  const detected = record.events
    .slice(Math.max(fault, 0), Math.max(rollback, 0))
    .some(
      (event) =>
        event.kind === 'window' &&
        event.stats.version === record.candidate &&
        event.verdict === 'breach',
    );
  if (rollback >= 0 && !detected) problems.push('没有窗口能说明为什么回滚：是谁发现故障的？');
  for (const kind of ['publish', 'fault', 'rollback', 'recover', 'close'] as const) {
    if (!record.events.some((event) => event.kind === kind)) problems.push(`缺少 ${kind}`);
  }
  if (record.phase !== replayed.phase) {
    problems.push(`写着 ${record.phase}，按事件重放是 ${replayed.phase}`);
  }
  return problems;
}
// endregion audit
