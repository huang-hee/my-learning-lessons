import { once } from 'node:events';
import { createServer } from 'node:http';
import { createKnowledgeClient, SdkError } from './index.ts';

const headerWritten = Promise.withResolvers<void>();
const server = createServer((request, response) => {
  // 演示数据和故障只由本机教学服务产生。
  if (request.method === 'POST') {
    request.resume();
    response.end(
      JSON.stringify({ status: 'refused', answer: null, reason: 'no_evidence', citations: [] }),
    );
  } else if (request.url?.endsWith('/slow/2')) {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.write('{"version":');
    headerWritten.resolve();
  } else if (request.url?.endsWith('/broken/2')) {
    response.end('{');
  } else if (request.url?.endsWith('/2')) {
    response.end(
      JSON.stringify({
        doc_id: 'expense-policy',
        version: 2,
        title: '差旅与报销',
        markdown: '住宿每晚最高报销 650 元。',
      }),
    );
  } else {
    response.writeHead(404).end(JSON.stringify({ error: 'not_found' }));
  }
});

async function report(request: Promise<unknown>): Promise<void> {
  try {
    const result = await request;
    console.log(JSON.stringify(result));
  } catch (error) {
    if (!(error instanceof SdkError)) {
      console.log(String(error));
      return;
    }
    console.log(
      [error.code, error.status, error.serverCode].filter((item) => item !== undefined).join(' / '),
    );
  }
}

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (!address || typeof address === 'string') throw new Error('无法读取本机端口。');
const client = createKnowledgeClient({
  origin: `http://127.0.0.1:${address.port}`,
  token: 'demo-travel-reader',
});
const key = { kbId: 'travel', docId: 'expense-policy', version: 2 };
try {
  console.log('第 1 幕　读取引用指向的版本');
  await report(client.document(key));
  console.log('第 2 幕　有业务结果，也可能是拒答');
  await report(client.ask({ kbId: key.kbId, question: '办公椅能报销吗？' }));
  console.log('第 3 幕　区分 HTTP 错误和坏 JSON');
  await report(client.document({ ...key, version: 99 }));
  await report(client.document({ ...key, docId: 'broken' }));
  console.log('第 4 幕　正文没传完时取消');
  const controller = new AbortController();
  const result = report(client.document({ ...key, docId: 'slow' }, controller.signal));
  const phase = await Promise.race([
    headerWritten.promise.then(() => 'sent'),
    result.then(() => 'ended'),
  ]);
  if (phase === 'sent') controller.abort('离开页面');
  // 给未完成取消处理的练习代码一个退出路径。
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      server.closeAllConnections();
      resolve();
    }, 1500);
  });
  await Promise.race([result, deadline]).finally(() => clearTimeout(timer));
  await result;
} finally {
  server.close();
  server.closeAllConnections();
}
