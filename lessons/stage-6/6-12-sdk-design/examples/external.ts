/**
 * 把 SDK 打包，装进一个临时的空项目，再去连 4.20 的真实服务。
 * node examples/external.ts [--mine]，--mine 用 workspace/6.12 里自己写的。需要 python3（3.12 或更新）。
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createPackRoom, run } from '../dev/pack.ts';

const lesson = join(import.meta.dirname, '..');
const repo = join(lesson, '../../..');
const mine = process.argv.includes('--mine');
const room = createPackRoom(mine ? join(repo, 'workspace/6.12') : join(lesson, 'solution'));
const script = join(repo, 'lessons/stage-4/4-20-knowledge-base-agent/solution/knowledge_server.py');
const database = join(room.packageDir, '..', 'kb.sqlite3');
const server = spawn('python3', ['-B', script, '--db', database, '--port', '0', '--seed'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
const closed = once(server, 'close');

/** 服务启动后会打印自己的地址 */
async function readOrigin(): Promise<string> {
  for await (const line of createInterface(server.stdout)) {
    const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(line)?.[0];
    if (origin) return origin;
  }
  throw new Error('4.20 的服务没有启动起来');
}

try {
  const origin = await readOrigin();
  const installed = await room.install();
  if (!installed.ok) throw new Error(installed.reason);
  const { appDir, files } = installed.value;
  console.log(`包里有 ${files.length} 个文件：${files.join('、')}`);

  copyFileSync(join(import.meta.dirname, 'consumer.ts'), join(appDir, 'consumer.ts'));
  const errors = (await room.checkTypes(['consumer.ts'])).get('consumer.ts') ?? [];
  console.log(`使用方的类型检查：${errors.length === 0 ? '通过' : errors.join('\n')}`);
  const { output } = await run(process.execPath, ['consumer.ts', origin], appDir);
  console.log(output);
} finally {
  server.kill();
  await closed;
  room.dispose();
}
