import type { DrillEvent, DrillPlan, DrillRecord } from './types.ts';

export function startRecord(
  plan: Pick<DrillPlan, 'id' | 'owner' | 'stable' | 'candidate' | 'policy'>,
): DrillRecord {
  const { id, owner, stable, candidate, policy } = plan;
  return { id, owner, stable, candidate, policy, phase: 'planned', events: [] };
}

/** 第 3 步：记一个事件，返回新的记录。不合规则就抛错，原来的记录不变 */
export function append(record: DrillRecord, event: DrillEvent): DrillRecord {
  void event;
  return record;
}

/** 第 3 步：从头重放一份记录，返回发现的问题 */
export function audit(record: DrillRecord): string[] {
  void record;
  return ['第 3 步的 audit 还没有写'];
}
