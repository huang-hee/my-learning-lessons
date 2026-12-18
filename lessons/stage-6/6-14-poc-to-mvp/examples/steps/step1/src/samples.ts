import type { ReviewRow } from './index.ts';

export const sample: ReviewRow = {
  id: 'F01',
  receivedAt: '2026-04-06T09:00:00+08:00',
  team: '华东差旅支持',
  topic: '境内住宿标准',
  origin: 'case',
  scenario: 'standard',
  outcome: 'usable',
  critical: false,
};

const exclusions: ReviewRow[] = [
  { ...sample, id: 'X01', team: '华北差旅支持' },
  { ...sample, id: 'X02', topic: '高铁席别' },
  { ...sample, id: 'X03', origin: 'retry' },
  { ...sample, id: 'X04', origin: 'health-check' },
  { ...sample, id: 'X05', receivedAt: '2026-04-10T18:00:00+08:00' },
];

const exceptions: ReviewRow[] = [
  { ...sample, id: 'E01', scenario: 'unknown', outcome: 'handed-off' },
  { ...sample, id: 'E02', scenario: 'conflict', outcome: 'handed-off' },
  { ...sample, id: 'E03', scenario: 'no-access', outcome: 'handed-off' },
];

export function observations(usable: number, total: number): ReviewRow[] {
  const standard = Array.from({ length: total }, (_, offset): ReviewRow => ({
    ...sample,
    id: `F${String(offset + 1).padStart(2, '0')}`,
    outcome: offset < usable ? 'usable' : 'incorrect',
  }));
  return [...standard, ...exceptions, ...exclusions];
}

export const reviewAt = '2026-04-10T18:00:00+08:00';
