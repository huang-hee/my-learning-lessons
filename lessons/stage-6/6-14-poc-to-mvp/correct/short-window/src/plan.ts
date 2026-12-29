import type { Plan } from './forms.ts';

export const plan: Plan = {
  question: '系统列出的缺项准不准，准到陈立可以照着发，不必回头对原文',
  usableWhen: '四项里缺哪几项，系统和人工标注逐项相同',
  startAt: '2026-07-08T00:00:00+08:00',
  endAt: '2026-07-18T00:00:00+08:00',
  reviewAt: '2026-07-24T10:00:00+08:00',
  team: '城东片区',
  topic: '报修缺项核对',
  minStandard: 35,
  targetPercent: 90,
  exceptions: [
    {
      kind: 'safety',
      min: 1,
      owner: '陈立：调度员，负责城东',
      withinMinutes: 5,
      contact: 'phone',
      action: '问清有没有人受伤，再通知维修商',
    },
    {
      kind: 'multi-device',
      min: 1,
      owner: '调度员 陈立',
      withinMinutes: 30,
      contact: 'message',
      action: '一台设备拆一张单，分别补问',
    },
    {
      kind: 'photo-only',
      min: 2,
      owner: '调度员 陈立',
      withinMinutes: 45,
      contact: 'phone',
      action: '回复门店，请他们打字说明故障',
    },
  ],
  critical: {
    events: [
      { kind: 'unconfirmed', what: '群里出现了陈立没点过的补问' },
      { kind: 'data-leak', what: '送到外部模型的内容里查到手机号' },
      { kind: 'data-leak', what: '送到外部模型的内容里查到照片' },
    ],
    owner: '我方值班工程师',
    withinMinutes: 10,
    first: 'close-entry',
    next: '在群里告诉陈立改回手工补问，当天下午开会复盘原因',
  },
  baseline: {
    metric: '补问一张工单花的分钟数，中位数',
    before: 12,
    unit: '分钟',
    source: '六月第三周的登记表，两张没登记的没有算',
    again: '试验那几天照旧让陈立登记，算法不变',
  },
  reviewers: { first: '孙倩', second: '值班调度员·陈 立', decider: '运营总监 沈国平' },
  rerun: [
    { when: 'prompt', scope: 'all', how: '重点看原来对、现在错的' },
    { when: 'model', scope: 'all', how: '供应商更新版本也算，跑三遍' },
  ],
  exits: {
    stop: { owner: '我方值班工程师', action: '写清经过交给林悦，她同意才能再开' },
    hold: {
      owner: '我方交付工程师',
      action: '列出缺的件数，延长到下一个整周再看',
      keepsTarget: true,
    },
    iterate: {
      owner: '我方交付工程师',
      action: '归类失败原因，改完重跑整批样本',
      limit: { until: '2026-08-07' },
    },
    pilot: { owner: '沈国平：运营总监，签字', action: '批准城东先用两周' },
  },
  pilot: { users: ['调度员 陈立'], perDay: 6, days: 14 },
};
