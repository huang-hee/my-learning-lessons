/** pnpm lesson demo 6.11：同步一次老系统，再从 MCP 工具查询。--mine 换成 workspace 里的代码 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEGACY_ACCOUNT, startLegacy, type Fault } from '../legacy/server.ts';
import type * as ClientModule from '../solution/src/client.ts';
import type * as ServerModule from '../solution/src/index.ts';
import type * as StoreModule from '../solution/src/store.ts';
import type * as SyncModule from '../solution/src/sync.ts';
import { withMcpClient } from './mcp-client.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const load = (name: string) => import(join(target, 'src', name));
const { createLegacyClient } = (await load('client.ts')) as typeof ClientModule;
const { openStore, listQuarantine } = (await load('store.ts')) as typeof StoreModule;
const { syncStandards } = (await load('sync.ts')) as typeof SyncModule;
const { createStandardServer, openSnapshot } = (await load('index.ts')) as typeof ServerModule;

// 同步时刻写死，每次运行的输出才一样
const SYNCED_AT = Date.parse('2025-08-01T02:00:00Z');
const dir = mkdtempSync(join(tmpdir(), 'mll-6.11-'));
const path = join(dir, 'standards.sqlite');
// 第 3、5、7 个请求出故障，每次运行都一样
const FAULTS: Record<number, Fault> = { 3: 'hang', 5: 'error', 7: 'expire' };
const legacy = await startLegacy({ fault: ({ index }) => FAULTS[index] });
const store = openStore(path);

const OUTCOMES = {
  ok: '正常',
  denied: '账号或密码不对',
  'login-page': '会话失效，回了登录页',
  hang: '挂住，一直不回应',
  stall: '正文发到一半停住',
  error: 'HTTP 500',
  forbid: 'HTTP 403',
  busy: '太频繁',
  expire: '会话失效',
  redirect: '转到别的地址',
};

try {
  console.log('第一幕：同步，老系统收到的请求');
  const client = createLegacyClient({ origin: legacy.origin, ...LEGACY_ACCOUNT, timeoutMs: 1500 });
  const { total, accepted, quarantined } = await syncStandards(client, store, () => SYNCED_AT);
  const start = legacy.requests[0]?.at ?? 0;
  for (const { at, kind, page, outcome } of legacy.requests) {
    const what = kind === 'login' ? '登录     ' : `取第 ${page} 页`;
    const seconds = ((at - start) / 1000).toFixed(1).padStart(4);
    console.log(`  ${seconds} 秒  ${what}  ${OUTCOMES[outcome]}`);
  }

  console.log('第二幕：对账');
  console.log(`  源数据 ${total} 行 = 收下 ${accepted} 行 + 隔离 ${quarantined} 行`);
  for (const { sourceId, page, line, reason } of listQuarantine(store)) {
    console.log(`  第 ${page} 页第 ${line} 行，序号 ${sourceId}：${reason}`);
  }

  console.log('第三幕：从 MCP 工具查询');
  const snapshot = openSnapshot(path);
  await withMcpClient(createStandardServer(snapshot), async (mcp) => {
    for (const [city, grade, date] of [
      ['上海', '员工', '2025-06-30'],
      ['上海', '员工', '2025-07-01'],
      ['成都', '经理', '2025-08-01'],
      ['拉萨', '员工', '2025-08-01'],
    ]) {
      const { structuredContent } = await mcp.callTool({
        name: 'lookup_lodging_standard',
        arguments: { city, grade, date },
      });
      console.log(`  ${city} ${grade} ${date}：${JSON.stringify(structuredContent)}`);
    }
  });
  snapshot.close();
} catch (error) {
  // 练习还没写完时，说清停在哪里
  console.log(`停在这一步：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  store.close();
  await legacy.stop();
  rmSync(dir, { recursive: true, force: true });
}
