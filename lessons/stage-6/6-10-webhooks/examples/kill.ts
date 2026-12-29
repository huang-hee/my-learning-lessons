// 真的把服务进程杀掉一次：收下之后、处理完之前
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { signedHeaders } from '../solution/src/sign.ts';
import { openStore } from '../solution/src/store.ts';

const service = join(import.meta.dirname, '../solution/src/service.ts');
const directory = mkdtempSync(join(tmpdir(), 'lesson-6-10-kill-'));
const secret = randomBytes(32);
const path = join(directory, 'inbox.db');
const children: ChildProcess[] = [];

async function start(lookupDelayMs: number) {
  const child = spawn(process.execPath, [service], {
    env: {
      ...process.env,
      WEBHOOK_SOURCE: 'policy-hub',
      WEBHOOK_SECRETS: secret.toString('hex'),
      INBOX_PATH: path,
      HOST: '127.0.0.1',
      PORT: '0',
      LOOKUP_DELAY_MS: String(lookupDelayMs),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  // 端口由系统分配，从子进程自己打印的那一行里读，连到的一定是它
  const [line] = (await once(createInterface(child.stdout), 'line')) as [string];
  return { child, url: line.replace('接收地址 ', '') };
}

const inspect = () => {
  const db = openStore(path);
  const status = db.prepare('select status from inbox').get()?.['status'] as string;
  const tasks = db.prepare('select id from review_tasks').all().length;
  db.close();
  return `收件表 ${status}，核对任务 ${tasks} 条`;
};

try {
  // #region kill
  const first = await start(60_000); // 查答复要一分钟
  const body = Buffer.from(
    '{"id":"evt-1","type":"policy.published","library":"travel","policyId":"expense-policy","version":3}',
  );
  const headers = signedHeaders(body, secret, Date.now());
  const response = await fetch(first.url, { method: 'POST', headers, body });
  console.log(`投递 → ${response.status}，${inspect()}`);

  first.child.kill('SIGKILL'); // 相当于进程崩溃，来不及收尾
  await once(first.child, 'exit');
  console.log(`进程被杀 → ${inspect()}`);

  // 不想干等一分钟租约，直接把到期时间改成现在
  const db = openStore(path);
  db.prepare('update inbox set lease_until = ?').run(Date.now());
  db.close();

  const second = await start(0);
  while (!inspect().includes('done')) await delay(50);
  console.log(`重启并等租约到期 → ${inspect()}`);
  // #endregion kill
  second.child.kill('SIGTERM');
  await once(second.child, 'exit');
} finally {
  // 中途出错时，服务进程可能还活着
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
  rmSync(directory, { recursive: true, force: true });
}
