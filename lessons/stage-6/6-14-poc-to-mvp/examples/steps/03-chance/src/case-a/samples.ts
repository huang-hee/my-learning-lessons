// 案例 A 的合成复核记录
import type { ReviewRow } from '../forms.ts';

export const sample: ReviewRow = {
  id: 'F01',
  receivedAt: '2026-07-20T09:00:00+08:00',
  team: '华东差旅支持',
  topic: '境内住宿标准',
  origin: 'case',
  scenario: 'standard',
  outcome: 'usable',
  critical: false,
};

// #region excluded
const excluded: ReviewRow[] = [
  { ...sample, id: 'X01', team: '华北差旅支持' },
  { ...sample, id: 'X02', topic: '高铁席别' },
  { ...sample, id: 'X03', origin: 'retry' },
  { ...sample, id: 'X04', origin: 'health-check' },
  { ...sample, id: 'X05', receivedAt: '2026-07-24T18:00:00+08:00' },
];
// #endregion excluded

const exceptions: ReviewRow[] = [
  { ...sample, id: 'E01', scenario: 'unknown', outcome: 'handed-off' },
  { ...sample, id: 'E02', scenario: 'conflict', outcome: 'handed-off' },
  { ...sample, id: 'E03', scenario: 'no-access', outcome: 'handed-off' },
];

/** total 个普通件里有 usable 个可用，再加三类例外各一件和五条应当排除的 */
export function observations(usable: number, total: number): ReviewRow[] {
  const standard = Array.from({ length: total }, (_, offset): ReviewRow => ({
    ...sample,
    id: `F${String(offset + 1).padStart(2, '0')}`,
    outcome: offset < usable ? 'usable' : 'incorrect',
  }));
  return [...standard, ...exceptions, ...excluded];
}
