import type { Reference } from '../ui/composer/types.ts';

/** 可以引用的一版文档。发给服务端的是 document，不是标签 */
export interface PolicyDocument extends Reference {
  detail: string;
  document: { kbId: string; docId: string; version: number };
}

export const documents: PolicyDocument[] = [
  {
    id: 'expense-policy/2',
    label: '差旅制度 v2',
    detail: '差旅知识库，住宿上限 650 元/晚',
    document: { kbId: 'travel', docId: 'expense-policy', version: 2 },
  },
  {
    id: 'expense-policy/1',
    label: '差旅制度 v1',
    detail: '差旅知识库，历史版本',
    document: { kbId: 'travel', docId: 'expense-policy', version: 1 },
  },
  {
    id: 'welfare-policy/1',
    label: '福利制度 v1',
    detail: '行政知识库',
    document: { kbId: 'office', docId: 'welfare-policy', version: 1 },
  },
];

export const findDocument = (id: string) => documents.find((document) => document.id === id);
