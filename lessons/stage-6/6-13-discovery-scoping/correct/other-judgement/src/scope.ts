import type { Scope } from './case.ts';

export const scope: Scope = {
  goal: '让调度员打开工单就能看到坏的是哪类设备，查一次保修表就能派出去',
  includes: [
    {
      id: 'in-1',
      item: '每张城东工单给出一条派单建议，写明设备类别和依据的原话',
      scenario: 'suggest',
    },
  ],
  excludes: [
    { item: '照片', reason: '还没有打码方案', scenario: 'photo' },
    { item: '跳过确认直接派单', reason: '调度员不同意', scenario: 'auto' },
    { item: '结算审核代签、付款', reason: '财务不允许', scenario: 'pay' },
    { item: '其他四个片区', reason: '手上只有城东的工单' },
  ],
  assumptions: [{ item: '多数报修文字看得出是哪类设备', ifWrong: '看不出的不给建议，标成要补问' }],
  needs: [
    { item: '十张派错过的工单，标好正确的设备类别', owner: '陈立', due: '2026-07-02' },
    { item: '合同里写到场时限的那一页', owner: '方琴', due: '2026-07-01' },
  ],
  acceptance: [
    {
      id: 'ok-1',
      covers: 'in-1',
      sample: '七月第二周的全部有效工单，建议里的设备类别和陈立判断的一致',
      pass: { outOf: 30, atLeast: 27 },
      signer: '沈国平',
      due: '2026-07-20',
    },
  ],
  changes: [
    {
      ask: '维修费结算审核一起做',
      answer: '不做',
      cost: '省下来的时间用在派单建议上',
      decider: '沈国平',
      due: '2026-06-30',
    },
  ],
  owners: { client: '沈国平', delivery: '我方 小李' },
};
