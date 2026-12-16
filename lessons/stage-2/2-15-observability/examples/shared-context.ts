// 「当前是哪个请求」放在哪里：模块变量会串，AsyncLocalStorage 不会。
// 在课程目录 lessons/stage-2/2-15-observability 下运行：node examples/shared-context.ts

import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

// region module-variable
// 2.1 那种写法：请求编号放在模块变量里，深层代码直接读它
let current: string | undefined;

async function loadHistory(sessionId: string): Promise<string> {
  await sleep(20); // 假装查了一次数据库
  return `读取历史 ${sessionId}，reqId=${current ?? '（没有）'}`;
}

async function handle(reqId: string, sessionId: string): Promise<string> {
  current = reqId;
  return loadHistory(sessionId);
}
// endregion module-variable

console.log('① 模块变量：req-a、req-b 同时处理，深层代码读到的编号');
for (const line of await Promise.all([handle('req-a', 'ses_a'), handle('req-b', 'ses_b')])) {
  console.log(`   ${line}`);
}
console.log(`② 请求都结束了，定时任务里再读一次：reqId=${current ?? '（没有）'}`);

// region als
const storage = new AsyncLocalStorage<string>();

async function loadHistoryAls(sessionId: string): Promise<string> {
  await sleep(20);
  return `读取历史 ${sessionId}，reqId=${storage.getStore() ?? '（没有）'}`;
}

function handleAls(reqId: string, sessionId: string): Promise<string> {
  // run 里面发起的 await、定时器、I/O 回调，都记得自己属于哪一次 run
  return storage.run(reqId, () => loadHistoryAls(sessionId));
}
// endregion als

console.log('③ AsyncLocalStorage：同样两个请求同时处理');
for (const line of await Promise.all([handleAls('req-a', 'ses_a'), handleAls('req-b', 'ses_b')])) {
  console.log(`   ${line}`);
}
console.log(`④ 请求之外：getStore() 返回 ${String(storage.getStore())}`);
try {
  // 假设每个请求都有上下文，写成了 getStore()!.length
  console.log(storage.getStore()!.length);
} catch (error) {
  console.log(`⑤ 请求之外用 getStore()! 取：${(error as Error).name}: ${(error as Error).message}`);
}
