import type { Scope } from './case.ts';

export const scope: Scope = {
  goal: '城东片区的报修工单，缺的信息一次问齐，让调度员少花来回补问的时间',
  includes: [
    {
      id: 'P1',
      item: '读取报修文字，列出缺少设备编号、故障现象、开始时间、是否影响营业中的哪几项',
      scenario: 'S1',
    },
    { id: 'P2', item: '拟一条包含全部缺项的补问，陈立确认后由他发到群里', scenario: 'S1' },
    { id: 'P3', item: '文字送到模型网关之前去掉手机号', scenario: 'S1' },
  ],
  excludes: [
    {
      item: '识别报修照片',
      reason: '照片里有顾客和员工，打码方案还没有通过评审',
      scenario: 'S2',
    },
    { item: '不经调度员确认直接派单', reason: '派错的责任和到场时限没有定', scenario: 'S3' },
    { item: '结算审核和付款', reason: '审计要求两个人签字', scenario: 'S4' },
    { item: '城东以外四个片区的工单', reason: '只有城东一周的数据，先在一个片区验证' },
  ],
  assumptions: [
    {
      item: '6 月 15 日这一周的工单量能代表平时',
      ifWrong: '用七月第一周的导出重新数一遍，再调整验证的时间',
    },
    { item: '四项信息够维修商判断带什么配件', ifWrong: '请吴建军补充缺的项，重新标注样本' },
  ],
  needs: [
    {
      item: '试点用的只读账号和模型网关的调用额度',
      owner: '林悦',
      due: '2026-07-03',
      late: '晚几天，收样和验收就往后推几天',
    },
    {
      item: '20 张标好缺项的历史工单',
      owner: '陈立',
      due: '2026-07-03',
      late: '先用我方标的一版开工，陈立补看之前不算数',
    },
    {
      item: '现行维修合同里到场时限那一条的复印件',
      owner: '方琴',
      due: '2026-06-26',
      late: '范围里不写到场时限，不影响开工',
    },
  ],
  acceptance: [
    {
      id: 'A1',
      covers: 'P1',
      sample: '试点窗口里连续的 40 张城东工单，缺项和陈立的标注一致',
      pass: { atLeast: 36, outOf: 40 },
      signer: '陈立',
      due: '2026-07-24',
    },
    {
      id: 'A2',
      covers: 'P2',
      sample: '试点窗口里连续 30 张需要补问的工单，拟好的补问不用改就能发',
      pass: { atLeast: 24, outOf: 30 },
      signer: '陈立',
      due: '2026-07-24',
    },
    {
      id: 'A3',
      covers: 'P3',
      sample: '50 条放了手机号的测试文字，送出的请求里查不到手机号',
      pass: { atLeast: 50, outOf: 50 },
      signer: '林悦',
      due: '2026-07-10',
    },
  ],
  changes: [
    {
      ask: '顺便把维修费的结算审核做了',
      answer: '不做',
      cost: '可以另做一张工单和发票的对账清单，估计多两周，要先有一个月的数据',
      decider: '沈国平',
      due: '2026-07-31',
    },
    {
      ask: '八月底 62 家店全部上线',
      answer: '排后续',
      cost: '先看城东的验收结果，其他片区每接一个要重新标样本、培训一位调度员',
      decider: '沈国平',
      due: '2026-07-27',
    },
  ],
  owners: { client: '运营总监沈国平', delivery: '我方交付工程师' },
};
