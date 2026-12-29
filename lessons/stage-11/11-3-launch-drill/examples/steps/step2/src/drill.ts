import { startRecord } from './record.ts';
import type { DrillPlan, DrillRecord, Lab } from './types.ts';

export interface DrillResult {
  record: DrillRecord;
  /** 演练没走完的原因，走完了是 null */
  failure: string | null;
}

/** 第 4 步：启动新版本，放量，注入故障，切回，确认恢复 */
export function runDrill(lab: Lab, plan: DrillPlan): Promise<DrillResult> {
  void lab;
  return Promise.resolve({ record: startRecord(plan), failure: '第 4 步的 runDrill 还没有写' });
}
