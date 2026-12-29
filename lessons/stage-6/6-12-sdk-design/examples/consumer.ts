// #region ask
import { createKnowledgeClient, SdkError } from '@mll/workbench-sdk';

const client = createKnowledgeClient({
  origin: process.argv[2] ?? '',
  token: 'demo-travel-reader',
  timeoutMs: 5000,
});
const result = await client.ask({ kbId: 'travel', question: '过夜能报多少？' });
if (result.status !== 'answered') throw new Error(`没有得到回答：${result.reason}`);
console.log(`提问：${result.answer}`);

const [citation] = result.citations;
if (!citation) throw new Error('回答没有带引用');
const source = await client.document(citation);
const excerpt = Array.from(source.markdown).slice(citation.start, citation.end).join('');
const place = `${citation.kbId}/${citation.docId} 第 ${citation.version} 版`;
console.log(`引用：${place}，原文${excerpt === citation.quote ? '吻合' : '对不上'}`);
// #endregion ask

// #region failures
async function report(what: string, call: () => Promise<unknown>): Promise<void> {
  try {
    await call();
    console.log(`${what}：成功`);
  } catch (error) {
    if (!(error instanceof SdkError)) throw error;
    console.log(`${what}：${error.code} / ${error.status} / ${error.serverCode}`);
  }
}
const { docId } = citation;
await report('读财务库的同名文档', () => client.document({ kbId: 'finance', docId, version: 1 }));
await report('列出文档', () => client.documents('travel')[Symbol.asyncIterator]().next());
// #endregion failures
