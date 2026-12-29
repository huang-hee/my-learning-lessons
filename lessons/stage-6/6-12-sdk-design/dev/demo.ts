/** pnpm lesson demo 6.12：用 SDK 调教学知识库，看正常结果、故障和重试 */
import { join } from 'node:path';
import type * as Sdk from '../solution/src/index.ts';
import { SERVICE_TOKEN, startService, type Fault } from '../service/server.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { createKnowledgeClient, SdkError } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof Sdk;

let planned: Fault[] = [];
const service = await startService({ fault: () => planned.shift() });
const client = createKnowledgeClient({
  origin: service.origin,
  token: SERVICE_TOKEN,
  onRequest: ({ method, path, attempt, error }) => {
    const result = error ? `${error.code}${error.status ? ` ${error.status}` : ''}` : '成功';
    console.log(`   · ${method} ${path} 第 ${attempt} 次：${result}`);
  },
});

/** 按顺序让接下来的几个请求出故障，再打印调用方得到的结果 */
async function show(title: string, faults: Fault[], call: () => Promise<unknown>): Promise<void> {
  planned = [...faults];
  console.log(title);
  try {
    console.log('   得到', JSON.stringify(await call()));
  } catch (error) {
    if (!(error instanceof SdkError)) {
      console.log('   抛出', String(error));
      return;
    }
    const { code, status, serverCode } = error;
    console.log('   抛出', JSON.stringify({ code, status, serverCode, message: error.message }));
  }
}

const key = { kbId: 'travel', docId: 'expense-policy', version: 1 };
try {
  await show('① 提问，再按引用读原文', [], async () => {
    const result = await client.ask({ kbId: 'travel', question: '过夜能报多少？' });
    if (result.status !== 'answered') return result;
    const [citation] = result.citations;
    return citation && (await client.document(citation)).markdown;
  });
  await show('② 服务端新增了一种拒答原因', [], () =>
    client.ask({ kbId: 'travel', question: '团建能报销吗？' }),
  );
  await show('③ 列文档，拿到 4 条就停', [], async () => {
    const titles: string[] = [];
    for await (const { title } of client.documents('travel')) {
      titles.push(title);
      if (titles.length === 4) break;
    }
    return titles;
  });
  await show('④ 读原文，连着两次失败', [{ status: 503 }, 'drop'], () => client.document(key));
  await show('⑤ 提问失败，不自动重试', [{ status: 503 }], () =>
    client.ask({ kbId: 'travel', question: '过夜能报多少？' }),
  );
  await show('⑥ 原文不存在', [], () => client.document({ ...key, version: 99 }));
  await show('⑦ 网关返回 502 页面，一直不好', ['html', 'html', 'html'], () => client.document(key));
  await show('⑧ 正文传到一半不动了，时限 0.3 秒', ['stall'], () =>
    client.document(key, { timeoutMs: 300 }),
  );
} finally {
  await service.stop();
}
