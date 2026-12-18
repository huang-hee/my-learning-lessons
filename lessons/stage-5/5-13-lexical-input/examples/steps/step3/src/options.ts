export type DocumentRef = { kbId: string; docId: string; version: number };

export type Option =
  | { kind: '@'; id: string; label: string; detail: string; document: DocumentRef }
  | { kind: '/'; id: string; label: string; detail: string; text: string };

export const options: Option[] = [
  {
    kind: '@',
    id: 'expense-policy/2',
    label: '差旅制度 v2',
    detail: '差旅知识库 · 住宿上限 650 元/晚',
    document: { kbId: 'travel', docId: 'expense-policy', version: 2 },
  },
  {
    kind: '@',
    id: 'expense-policy/1',
    label: '差旅制度 v1',
    detail: '差旅知识库 · 历史版本',
    document: { kbId: 'travel', docId: 'expense-policy', version: 1 },
  },
  {
    kind: '/',
    id: 'check',
    label: '核对住宿标准',
    detail: '插入提问模板',
    text: '请核对每晚住宿上限，并给出制度出处。',
  },
  {
    kind: '/',
    id: 'draft',
    label: '起草差旅通知',
    detail: '插入通知模板',
    text: '根据差旅制度起草一条住宿报销通知。',
  },
];

export type RequestPreview = { text: string; documents: DocumentRef[] };
