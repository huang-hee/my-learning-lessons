import type { AgentTemplate, Citation, Request } from './contracts.ts';

const lodging = {
  library: 'travel',
  document: 'expense-policy',
  revision: 2,
  clause: 'TRAVEL-07',
};

// 4.20 与 5.18 课内制度的摘录。此处版本属于文档内容。
export const lodgingEvidence: Citation = {
  ...lodging,
  excerpt: '住宿每晚最高报销 650 元。',
};

export const evidence: readonly Citation[] = [
  { ...lodging, revision: 1, excerpt: '住宿每晚最高报销 500 元。' },
  lodgingEvidence,
  {
    library: 'finance',
    document: lodging.document,
    revision: 1,
    clause: '审批金额',
    excerpt: '单笔超过 3000 元须财务主管审批。',
  },
];

// #region base-template
export const v1: AgentTemplate = {
  id: 'travel-draft',
  version: 'agent-1',
  reviewQueue: '差旅制度值班',
  rules: [{ topic: 'lodging', citation: lodging, exceptionTerms: ['超标', '例外'] }],
};
// #endregion base-template

// #region candidate
export const v2: AgentTemplate = {
  ...v1,
  version: 'agent-2',
  rules: [{ topic: 'lodging', citation: lodging, exceptionTerms: ['超标', '例外', '指定酒店'] }],
};
// #endregion candidate

export const ordinary: Request = {
  topic: 'lodging',
  question: '住宿每晚最高能报多少？',
  allowedLibraries: ['travel'],
};

export const exception: Request = {
  ...ordinary,
  question: '客户要求住指定酒店，差额怎么处理？',
};
