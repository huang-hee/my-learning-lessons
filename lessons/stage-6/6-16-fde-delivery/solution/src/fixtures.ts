import type { Citation, Document, Release } from './contract.ts';

const heading = '## 住宿标准（TRAVEL-07）';
const priorQuote = '住宿每晚最高报销 500 元。';
const currentQuote = '住宿每晚最高报销 650 元。';
const deadline = '## 报销期限\n出差结束后 15 个自然日内提交报销。\n';

export const documents: readonly Document[] = [
  {
    kbId: 'travel',
    docId: 'expense-policy',
    version: 1,
    markdown: `# 差旅与报销\n\n${heading}\n${priorQuote}\n\n${deadline}`,
  },
  {
    kbId: 'travel',
    docId: 'expense-policy',
    version: 2,
    markdown: `# 差旅与报销 🧳\n\n${heading}\n${currentQuote}\n\n${deadline}`,
  },
  {
    kbId: 'finance',
    docId: 'expense-policy',
    version: 1,
    markdown: '# 费用审批标准\n\n## 审批金额\n单笔超过 3000 元须财务主管审批。\n',
  },
];

function cite(document: Document, quote: string): Citation {
  const { kbId, docId, version, markdown } = document;
  const offset = markdown.indexOf(quote);
  if (offset < 0) throw new Error('演示引用必须存在于原文');
  const start = Array.from(markdown.slice(0, offset)).length;
  return { kbId, docId, version, start, end: start + Array.from(quote).length, quote };
}

const currentDocument = documents.find((row) => row.kbId === 'travel' && row.version === 2);
if (!currentDocument) throw new Error('缺少差旅当前版本');

const currentCitation = cite(currentDocument, currentQuote);
export const releases: readonly Release[] = [
  { id: 'pilot-a', citation: currentCitation },
  { id: 'pilot-b', citation: currentCitation },
  { id: 'bad-quote', citation: { ...currentCitation, quote: priorQuote } },
];
