/** 用 for await 翻页，找到就停。node examples/paging.ts */
import { SERVICE_TOKEN, startService } from '../service/server.ts';
import { createKnowledgeClient } from '../solution/src/index.ts';

const service = await startService();
const { origin } = service;
const token = SERVICE_TOKEN;

// #region use
const client = createKnowledgeClient({ origin, token });
const result = await client.ask({ kbId: 'travel', question: '过夜能报多少？' });
// #endregion use
console.log('提问的结果：', result.status);

const before = service.requests.length;
// #region paging
let count = 0;
for await (const document of client.documents('travel')) {
  count += 1;
  console.log(`   ${count}. ${document.title}`);
  if (count === 4) break;
}
// #endregion paging
console.log('一共请求了几页：', service.requests.length - before);
await service.stop();
