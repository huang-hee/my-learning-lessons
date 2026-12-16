import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, test } from 'vitest';
import { check, target } from './support.ts';

// 真的启动两次服务进程：内存里的数据随进程消失，只有写进文件的才能留到第二次
const dir = mkdtempSync(join(tmpdir(), 'lesson-2-7-restart-'));
const dbPath = join(dir, 'data', 'sessions.db');
const running = new Set<ChildProcess>();

afterAll(() => {
  for (const child of running) child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

interface Started {
  url: string;
  stop(): Promise<void>;
}

/** 启动 src/main.ts，等它输出 http://127.0.0.1:端口；没启动起来时带上它的输出报错 */
function startServer(): Promise<Started> {
  const child = spawn(
    process.execPath,
    ['src/main.ts', '--store', 'sqlite', '--db', dbPath, '--port', '0'],
    { cwd: target, env: { ...process.env, API_KEYS: 'judge-key:user_judge' }, stdio: 'pipe' },
  );
  running.add(child);
  let output = '';
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  return new Promise((resolve, reject) => {
    const fail = (why: string) => {
      child.kill('SIGKILL');
      // 判题输出的「实际」只显示一行：优先给出报错那一行
      const lines = output.trim().split('\n');
      const tail = lines.find((line) => /^\s*\w*Error\b/.test(line)) ?? lines.at(-1) ?? '';

      reject(
        new Error(
          `用 node src/main.ts --store sqlite --db <文件> 启动服务${why}\n期望：服务启动，输出监听地址\n实际：${tail.trim() || '（没有输出）'}`,
        ),
      );
    };
    const timer = setTimeout(() => fail('，20 秒内没有输出监听地址'), 20_000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
      if (match !== null) {
        clearTimeout(timer);
        resolve({
          url: match[0],
          async stop() {
            child.kill('SIGTERM');
            const forced = setTimeout(() => child.kill('SIGKILL'), 5000);
            await exited;
            clearTimeout(forced);
            running.delete(child);
          },
        });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      fail(`，进程退出了（退出码 ${code}）`);
    });
  });
}

const headers = { authorization: 'Bearer judge-key', 'content-type': 'application/json' };

test('用 --store sqlite 启动时，重启服务后数据还在', { timeout: 60_000 }, async () => {
  const first = await startServer();
  const title = `重启前创建 ${Date.now()}`;
  let created: Response;
  try {
    created = await fetch(`${first.url}/api/sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title }),
    });
  } finally {
    await first.stop();
  }
  check(
    created.status === 201,
    '第一次启动后创建会话失败',
    '201',
    `${created.status} ${await created.text()}`,
  );
  check(
    existsSync(dbPath),
    '没有在 --db 指定的位置建数据库文件',
    `存在 ${dbPath}`,
    '文件不存在：main.ts 可能没有把 --db 交给 SQLite 仓储',
  );

  const second = await startServer();
  try {
    const listed = await fetch(`${second.url}/api/sessions`, { headers });
    const text = await listed.text();
    check(
      listed.status === 200 && text.includes(title),
      '重启后会话列表里没有重启前创建的会话：--store sqlite 时组装根要用 SQLite 仓储',
      `列表里有「${title}」`,
      `${listed.status} ${text}`,
    );
  } finally {
    await second.stop();
  }
});
