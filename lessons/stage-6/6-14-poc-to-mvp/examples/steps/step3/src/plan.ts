export type ExceptionKind = 'unknown' | 'conflict' | 'no-access';

export interface Plan {
  startAt: string;
  endAt: string;
  team: string;
  topic: string;
  minStandard: number;
  minPerException: number;
  targetPercent: number;
}

export const exceptionKinds: readonly ExceptionKind[] = ['unknown', 'conflict', 'no-access'];

// #region pilot-plan
export const plan: Plan = {
  startAt: '2026-04-06T09:00:00+08:00',
  endAt: '2026-04-10T18:00:00+08:00',
  team: '华东差旅支持',
  topic: '境内住宿标准',
  minStandard: 20,
  minPerException: 1,
  targetPercent: 90,
};
// #endregion pilot-plan
