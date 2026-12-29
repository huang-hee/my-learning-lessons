// 创建运行的应答丢了，两边的库怎样重新对上。用的是工作台 BFF 的真实代码。
// node examples/lost-response.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentError,
  type AgentClient,
  type AgentRun,
} from '../../../../projects/stage12/bff/src/agent.ts';
import { createRunCreations } from '../../../../projects/stage12/bff/src/run-creations.ts';
import { Store } from '../../../../projects/stage12/bff/src/store.ts';

// region fake-core
/** 假的 Agent Core：按幂等键存运行，第一次的应答在半路丢掉 */
const coreRuns = new Map<string, AgentRun>();
let dropResponse = true;

const agent = {
  createRun({ idempotencyKey }: { idempotencyKey: string }) {
    const existing = coreRuns.get(idempotencyKey);
    const run: AgentRun = existing ?? {
      id: `run-${coreRuns.size + 1}`,
      upstreamSessionId: 'core-session-1',
      status: 'queued',
      createdAt: new Date().toISOString(),
      lastSeq: 0,
    };
    coreRuns.set(idempotencyKey, run);
    if (dropResponse) {
      dropResponse = false;
      return Promise.reject(new AgentError(504, 'timeout', '任务服务响应超时', true));
    }
    return Promise.resolve({ ...run, created: existing === undefined });
  },
} as unknown as AgentClient;
// endregion fake-core

const dir = mkdtempSync(join(tmpdir(), 'mll-12-2-'));
const store = new Store(join(dir, 'bff.sqlite'));
const context = {
  requestId: 'req-1',
  tenantId: 'acme',
  subjectId: 'alice',
  scopes: ['runs:write'],
};
const workspace = store.workspace(context);
const session = store.createSession(workspace.id, '差旅核对').session;

function show(when: string): void {
  const waiting = store.pendingRunSessions().length;
  const runs = store.listRuns(session.id).map(({ id, status }) => `${id} ${status}`);
  const core = [...coreRuns.values()].map(({ id, status }) => `${id} ${status}`);
  console.log(when);
  console.log(`  BFF：待确认的意向 ${waiting} 条，运行 [${runs.join('、')}]`);
  console.log(`  Core：运行 [${core.join('、')}]`);
}

// region recover
const creations = createRunCreations({ store, agent, onStored() {}, intervalMs: 50 });

await creations
  .create(context, session.id, { input: '核对上海住宿费' }, 'key-1')
  .catch((error: unknown) => console.log(`页面收到：${(error as Error).message}`));
show('① 应答丢了');

// 恢复任务每隔一会儿拿原来的键再问一次 Core
creations.start();
while (store.pendingRunSessions().length > 0) await new Promise((done) => setTimeout(done, 20));
show('② 后台用原来的键再问一次');
// endregion recover

// region trust-core
// Core 把任务做完了，BFF 还停在 queued。读运行时问 Core，按 Core 的说法更新自己的副本
const done: AgentRun = { ...coreRuns.get('key-1')!, status: 'completed', lastSeq: 9 };
coreRuns.set('key-1', done);
show('③ 两边的状态不一致');
store.updateRun(store.findRun(context, done.id)!, done);
show('④ 以 Core 为准');
// endregion trust-core

await creations.close();
store.close();
rmSync(dir, { recursive: true });
