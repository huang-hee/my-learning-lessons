// 案例 A 差旅报销的范围说明
import type { Scope } from '../../solution/src/forms.ts';

// #region promise
export const scope: Scope = {
  goal: '报销专员回答境内住宿标准时，不用自己找制度版本，拿到草稿核对一遍就能答复',
  includes: [
    {
      id: 'P1',
      item: '按入住日找到适用的制度版本，给出上限和原文出处',
      scenario: 'S1',
    },
    {
      id: 'P2',
      item: '缺入住日或城市时，列出要补问的字段，不猜',
      scenario: 'S1',
    },
  ],
  excludes: [
    {
      item: '批准或退回报销单',
      reason: '试点账号没有写权限，由秦岚操作',
      scenario: 'S3',
    },
    {
      item: '活动超限的例外单',
      reason: '不知道一周有多少张，先补数据',
      scenario: 'S2',
    },
    {
      item: '机票、餐补和境外住宿',
      reason: '只核对过境内住宿这一章',
    },
  ],
  // #endregion promise
  // #region conditions
  assumptions: [
    {
      item: '制度换版时，库里会同时更新生效日期',
      ifWrong: '草稿入口先停，由许宁按原来的办法答复，直到日期补齐',
    },
  ],
  needs: [
    {
      item: '试点用的只读账号',
      owner: '审批负责人 秦岚',
      due: '2026-07-15',
      late: '收样和验收顺延同样的天数',
    },
    {
      item: '20 条标好正确答案的历史咨询',
      owner: '报销专员 许宁',
      due: '2026-07-17',
      late: '7 月 20 日不开始收样',
    },
  ],
  acceptance: [
    {
      id: 'A1',
      covers: 'P1',
      sample: '7 月 20 日起连续 20 条普通住宿咨询，金额、版本和出处都对，许宁不用再查一遍',
      pass: { atLeast: 18, outOf: 20 },
      signer: '报销主管 罗敏',
      due: '2026-07-27',
    },
    {
      id: 'A2',
      covers: 'P2',
      sample: '10 条故意去掉入住日或城市的咨询，都列出缺的字段，没有一条给出金额',
      pass: { atLeast: 10, outOf: 10 },
      signer: '报销专员 许宁',
      due: '2026-07-17',
    },
  ],
  // #endregion conditions
  // #region changes
  changes: [
    {
      ask: '顺便把审批也做了',
      answer: '不做',
      cost: '要先改权限和审批责任，这两件事不归这个项目定',
      decider: '审批负责人 秦岚',
      due: '2026-07-10',
    },
  ],
  owners: { client: '报销主管 罗敏', delivery: '我方 交付工程师' },
};
// #endregion changes
