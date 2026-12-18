// #region ask
import { createKnowledgeClient, SdkError } from '@mll/workbench-sdk';

const origin = process.argv[2];
if (!origin) throw new Error('需要传入本机知识库地址。');
const client = createKnowledgeClient({ origin, token: 'demo-travel-reader' });
const signal = AbortSignal.timeout(5000);
const result = await client.ask({ kbId: 'travel', question: '过夜能报多少？' }, signal);
if (result.status !== 'answered' || !result.answer.includes('650 元'))
  throw new Error('差旅回答不符合演示数据。');
const citation = result.citations.find(({ docId }) => docId === 'expense-policy');
if (!citation || citation.version !== 2) throw new Error('没有收到住宿制度第 2 版引用。');
const current = await client.document(citation, signal);
const excerpt = Array.from(current.markdown).slice(citation.start, citation.end).join('');
if (excerpt !== citation.quote) throw new Error('原文与引用不匹配。');
console.log(`提问：${result.answer}`);
console.log(`引用：${citation.kbId}/${citation.docId} v${citation.version}，原文吻合`);
// #endregion ask

// #region old-version
const older = await client.document(
  { kbId: citation.kbId, docId: citation.docId, version: 1 },
  signal,
);
if (!older.markdown.includes('500 元')) throw new Error('未读到第 1 版住宿标准。');
console.log('历史原文：v1 含 500 元');

try {
  await client.document({ kbId: 'finance', docId: citation.docId, version: 1 }, signal);
  throw new Error('意外读到了财务知识库。');
} catch (error) {
  if (!(error instanceof SdkError) || error.status !== 404 || error.serverCode !== 'not_found')
    throw error;
  console.log(`跨库回读：${error.code} / ${error.status} / ${error.serverCode}`);
}
// #endregion old-version
