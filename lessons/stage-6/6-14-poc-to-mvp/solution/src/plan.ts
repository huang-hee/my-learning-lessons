import type { CriticalRule, ExceptionRule, Plan } from './forms.ts';
import type { CriticalKind, ExceptionKind } from './case.ts';

const exceptions: (ExceptionRule & { kind: ExceptionKind })[] = [
  {
    kind: 'photo-only',
    min: 1,
    owner: '陈立',
    withinMinutes: 60,
    contact: 'message',
    action: '请门店补一句文字说明',
  },
  {
    kind: 'multi-device',
    min: 1,
    owner: '陈立',
    withinMinutes: 60,
    contact: 'none',
    action: '拆成几张工单，每台设备一张',
  },
  {
    kind: 'safety',
    min: 1,
    owner: '陈立',
    withinMinutes: 10,
    contact: 'phone',
    action: '让门店的人先离开并断电，再派维修商',
  },
];

const events: (CriticalRule['events'][number] & { kind: CriticalKind })[] = [
  { kind: 'data-leak', what: '手机号或照片被送到了外部模型' },
  { kind: 'unconfirmed', what: '补问没有经过调度员确认就发到了群里' },
];

/** 案例 B 报修缺项核对的验证计划，依据是 materials/范围说明.md */
export const plan: Plan = {
  question: '调度员拿到系统列出的缺项，能不能不再自己读一遍工单就发出补问',
  usableWhen: '列出的缺项和两位调度员定下的标注完全一样，多一项、少一项都不算',
  startAt: '2026-07-06T00:00:00+08:00',
  endAt: '2026-07-20T00:00:00+08:00',
  reviewAt: '2026-07-24T10:00:00+08:00',
  team: '城东片区',
  topic: '报修缺项核对',
  minStandard: 40,
  targetPercent: 90,
  exceptions,
  critical: {
    events,
    owner: '我方交付工程师',
    withinMinutes: 15,
    first: 'close-entry',
    next: '通知陈立按原来的办法补问，保留请求编号给林悦',
  },
  baseline: {
    metric: '每张需要补问的工单，补问用时的中位数',
    before: 12,
    unit: '分钟',
    source: '6 月 15 日到 21 日的登记，没登记的不算',
    again: '窗口内每张都登记，仍由陈立填，取中位数，写明几张没登记',
  },
  reviewers: { first: '陈立', second: '孙倩', decider: '沈国平' },
  rerun: [
    { when: 'model', scope: 'all', how: '每张跑 3 次，3 次都对才算可用' },
    { when: 'prompt', scope: 'all', how: '每张跑 3 次，和上一轮逐张对比' },
    { when: 'answer', scope: 'all', how: '四项信息有增减时，先由陈立改标注' },
  ],
  exits: {
    stop: { owner: '林悦', action: '查清原因并确认不再发生，同意之后才约下一轮' },
    hold: { owner: '陈立', action: '写明缺多少张、缺哪一类，另约一周补', keepsTarget: true },
    iterate: {
      owner: '我方交付工程师',
      action: '按没过的样本改，重跑全部样本，再开新窗口',
      limit: { maxRounds: 2 },
    },
    pilot: { owner: '沈国平', action: '签字后开放给陈立一个人用一周' },
  },
  pilot: { users: ['陈立'], perDay: 8, days: 7 },
};
