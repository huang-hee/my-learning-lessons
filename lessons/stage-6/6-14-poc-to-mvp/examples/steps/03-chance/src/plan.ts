import type { CriticalRule, ExceptionRule, Plan } from './forms.ts';
import type { CriticalKind, ExceptionKind } from './case.ts';

const exceptions: (ExceptionRule & { kind: ExceptionKind })[] = [];

const events: (CriticalRule['events'][number] & { kind: CriticalKind })[] = [];

/** 案例 B 报修缺项核对的验证计划，依据是 materials/范围说明.md */
export const plan: Plan = {
  question: '',
  usableWhen: '',
  startAt: '2026-07-06T00:00:00+08:00',
  endAt: '2026-07-06T00:00:00+08:00',
  reviewAt: '2026-07-24T10:00:00+08:00',
  team: '',
  topic: '',
  minStandard: 0,
  targetPercent: 0,
  exceptions,
  critical: { events, owner: '', withinMinutes: 0, first: 'log-only', next: '' },
  baseline: { metric: '', before: 0, unit: '', source: '', again: '' },
  reviewers: { first: '', second: '', decider: '' },
  rerun: [],
  exits: {
    stop: { owner: '', action: '' },
    hold: { owner: '', action: '', keepsTarget: false },
    iterate: { owner: '', action: '', limit: { maxRounds: 0 } },
    pilot: { owner: '', action: '' },
  },
  pilot: { users: [], perDay: 0, days: 0 },
};
