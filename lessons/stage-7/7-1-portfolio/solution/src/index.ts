import type { Portfolio } from './report.ts';

// region story
const story = {
  title: '差旅制度核对 · 课程项目',
  problem: '申请人拿着旧住宿标准问现在能报多少。财务需要找到现行条款，看过原文后再决定如何答复。',
  decision:
    '引用保留知识库、文档与版本。直接引用最新页只需保存文档 ID，但制度更新后旧回答会指到新规则。信息不足或问题跨主题时，请人工确认适用条件。',
  myWork:
    '我执行并复核了六条课堂请求，按引用的版本和区间核对原文，并用同一组证据编排了实时演示和离线回看。',
  reused:
    '4.20 提供知识库服务、文档种子和教学身份。5.18 提供原文与人工确认界面，本页测的是 4.20 接口。',
  limits:
    '流程止于核对和人工答复。我尚未接入企业身份、报销审批或生产数据，也没有测量实际节省的时间。',
};
// endregion story

// region evidence
const evidence: Pick<Portfolio, 'scope' | 'evidence'> = {
  scope: 'classroom',
  evidence: ['current', 'cited', 'history', 'missing', 'ambiguous', 'forbidden'],
};
// endregion evidence

// region live
const live: Portfolio['live'] = [
  'current',
  'cited',
  'history',
  'missing',
  'ambiguous',
  'forbidden',
];
// endregion live

// region fallback
const fallback: Portfolio['fallback'] = [
  'current',
  'cited',
  'history',
  'missing',
  'ambiguous',
  'forbidden',
];
// endregion fallback

export const portfolio: Portfolio = { ...story, ...evidence, live, fallback };
