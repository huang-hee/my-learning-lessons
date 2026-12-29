// 案例 A 差旅报销的验证计划
import type { Plan } from '../forms.ts';

/** 生成文档时，三类例外写给业务方看的说明 */
export const kindText = {
  unknown: '制度里查不到',
  conflict: '两份制度互相冲突',
  'no-access': '没有权限看那条制度',
};

// #region numbers
export const plan: Plan = {
  question: '报销专员拿到草稿后，能不能不再查一遍制度就答复',
  usableWhen: '金额、版本、出处都对，许宁不用再查一遍制度',
  startAt: '2026-07-20T09:00:00+08:00',
  endAt: '2026-07-24T18:00:00+08:00',
  reviewAt: '2026-07-27T10:00:00+08:00',
  team: '华东差旅支持',
  topic: '境内住宿标准',
  minStandard: 20,
  targetPercent: 90,
  // #endregion numbers
  // #region handover
  exceptions: [
    {
      kind: 'unknown',
      min: 1,
      owner: '许宁',
      withinMinutes: 60,
      contact: 'none',
      action: '按原来的办法查制度',
    },
    {
      kind: 'conflict',
      min: 1,
      owner: '高远',
      withinMinutes: 240,
      contact: 'none',
      action: '裁定用哪一条',
    },
    {
      kind: 'no-access',
      min: 1,
      owner: '许宁',
      withinMinutes: 60,
      contact: 'message',
      action: '说明已经转给有权限的同事答复',
    },
  ],
  critical: {
    events: [
      { kind: 'data-leak', what: '受限条文展示给了没有权限的人' },
      { kind: 'unconfirmed', what: '草稿没有经过确认就发了出去' },
    ],
    owner: '我方值班工程师',
    withinMinutes: 15,
    first: 'close-entry',
    next: '把没办完的转回人工队列，通知罗敏',
  },
  // #endregion handover
  // #region baseline
  baseline: {
    metric: '每条咨询从看到到答复的用时，取中位数',
    before: 6,
    unit: '分钟',
    source: '许宁连续 5 条掐表：4、5、6、6、9',
    again: '试点时同一个人、同样从看到开始掐表',
  },
  reviewers: { first: '许宁', second: '孟晓', decider: '高远' },
  // #endregion baseline
  // #region actions
  rerun: [
    { when: 'model', scope: 'all', how: '每条跑 3 次' },
    { when: 'prompt', scope: 'all', how: '每条跑 3 次' },
    { when: 'answer', scope: 'affected', how: '先改用了旧版制度的答案' },
  ],
  exits: {
    stop: {
      owner: '我方值班工程师',
      action: '修好并用同样的条件证实不再发生，再约新一轮',
    },
    hold: {
      owner: '许宁',
      action: '写明缺哪几件，另约一段时间补',
      keepsTarget: true,
    },
    iterate: {
      owner: '我方交付工程师',
      action: '改完重跑全部样本，再开新窗口',
      limit: { maxRounds: 2 },
    },
    pilot: {
      owner: '罗敏',
      action: '签字后给两名专员开放一周',
    },
  },
  pilot: { users: ['许宁', '孟晓'], perDay: 10, days: 5 },
};
// #endregion actions
