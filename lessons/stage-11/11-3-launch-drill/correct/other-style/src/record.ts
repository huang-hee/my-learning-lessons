import { judge } from './decide.ts';
import type { DrillEvent, DrillPlan, DrillRecord, Phase } from './types.ts';

export function startRecord(
  plan: Pick<DrillPlan, 'id' | 'owner' | 'stable' | 'candidate' | 'policy'>,
): DrillRecord {
  const { id, owner, stable, candidate, policy } = plan;
  return { id, owner, stable, candidate, policy, phase: 'planned', events: [] };
}

/** 按事件分支算出下一个阶段，不用表。不允许时返回 null */
function nextPhase(phase: Phase, event: DrillEvent): Phase | null {
  switch (event.kind) {
    case 'publish':
      return phase === 'planned' || phase === 'released' ? 'released' : null;
    case 'window':
      return ['released', 'degraded', 'rolled_back'].includes(phase) ? phase : null;
    case 'fault':
      return phase === 'released' ? 'degraded' : null;
    case 'rollback':
      return phase === 'released' || phase === 'degraded' ? 'rolled_back' : null;
    case 'recover':
      return phase === 'rolled_back' ? 'recovered' : null;
    case 'close':
      return phase === 'recovered' ? 'closed' : null;
  }
}

/** 从前往后数回滚后连续达标的窗口，超标就清零 */
function healthyRun(record: DrillRecord): number {
  let rolledBackAt = Infinity;
  let run = 0;
  for (const event of record.events) {
    if (event.kind === 'rollback') rolledBackAt = event.at;
    if (event.kind !== 'window' || event.stats.version !== record.stable) continue;
    if (event.stats.from < rolledBackAt) continue;
    run = event.verdict === 'ok' ? run + 1 : 0;
  }
  return run;
}

function problemWith(record: DrillRecord, event: DrillEvent): string | null {
  if (nextPhase(record.phase, event) === null) return `${event.kind} 不能出现在 ${record.phase}`;
  if (event.at < (record.events.at(-1)?.at ?? -Infinity)) return `${event.kind} 时间倒退`;
  if (event.kind === 'rollback' && event.to !== record.stable) return `不能回滚到 ${event.to}`;
  if (event.kind === 'recover' && healthyRun(record) < record.policy.okWindows) return '还没有恢复';
  return null;
}

export function append(record: DrillRecord, event: DrillEvent): DrillRecord {
  const problem = problemWith(record, event);
  if (problem !== null) throw new TypeError(problem);
  const next = structuredClone(record);
  next.phase = nextPhase(record.phase, event) ?? record.phase;
  next.events.push(event);
  return next;
}

/** 遇到第一个不合规则的事件就停，后面的不再看 */
export function audit(record: DrillRecord): string[] {
  let replayed = startRecord(record);
  let detected = false;
  for (const event of record.events) {
    if (event.kind === 'window') {
      if (judge(event.stats, record.policy) !== event.verdict) return ['窗口的结论是假的'];
      detected ||= event.verdict === 'breach' && event.stats.version === record.candidate;
    }
    if (event.kind === 'fault') detected = false; // 注入以前的超标和这次故障无关
    if (event.kind === 'rollback' && !detected) return ['没有发现故障就回滚了'];
    const problem = problemWith(replayed, event);
    if (problem !== null) return [problem];
    replayed = append(replayed, event);
  }
  if (replayed.phase !== 'closed' || record.phase !== 'closed') return ['演练没有走完'];
  return record.events.some((event) => event.kind === 'fault') ? [] : ['没有注入故障'];
}
