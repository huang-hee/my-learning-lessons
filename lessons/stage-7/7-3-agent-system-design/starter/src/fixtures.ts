import type { Citation, Document, DraftRequest, Trace, Usage } from './contract.ts';

export const documents: readonly Document[] = [
  {
    kbId: 'travel',
    docId: 'expense-policy',
    version: 1,
    text: '差旅与报销\n住宿每晚最高报销 500 元。',
  },
  {
    kbId: 'travel',
    docId: 'expense-policy',
    version: 2,
    text: '差旅与报销 🧳\n住宿每晚最高报销 650 元。\n出差结束后 15 个自然日内提交报销。',
  },
  {
    kbId: 'finance',
    docId: 'expense-policy',
    version: 1,
    text: '费用审批标准\n单笔超过 3000 元须财务主管审批。',
  },
];

// 教学摘录，位置相对于本节的摘录文本。
export const citations: readonly Citation[] = [
  {
    kbId: 'finance',
    docId: 'expense-policy',
    version: 1,
    start: 7,
    end: 26,
    quote: '单笔超过 3000 元须财务主管审批。',
  },
  {
    kbId: 'travel',
    docId: 'expense-policy',
    version: 1,
    start: 6,
    end: 21,
    quote: '住宿每晚最高报销 500 元。',
  },
  {
    kbId: 'travel',
    docId: 'expense-policy',
    version: 2,
    start: 8,
    end: 23,
    quote: '住宿每晚最高报销 650 元。',
  },
];

export const request: DraftRequest = {
  kbId: 'travel',
  docId: 'expense-policy',
  version: 2,
  allowedKbIds: ['travel'],
  exception: false,
};

const regular: Trace = {
  intakeMs: 200,
  singleMs: 750,
  policyMs: 300,
  exceptionMs: 400,
  finishMs: 400,
};

// 40 个配对样本，用模拟时钟数据复算。每组代表同一请求在不同设计中的备选耗时。
export const traces: readonly Trace[] = [
  ...Array.from({ length: 36 }, () => regular),
  ...Array.from({ length: 2 }, () => ({ ...regular, singleMs: 1900, policyMs: 1900 })),
  ...Array.from({ length: 2 }, () => ({ ...regular, singleMs: 1900, exceptionMs: 2300 })),
];

export const usage: Record<'single' | 'policy' | 'exception' | 'merge', Usage> = {
  single: { inputTokens: 2200, outputTokens: 400 },
  policy: { inputTokens: 1000, outputTokens: 200 },
  exception: { inputTokens: 1500, outputTokens: 300 },
  merge: { inputTokens: 800, outputTokens: 100 },
};
