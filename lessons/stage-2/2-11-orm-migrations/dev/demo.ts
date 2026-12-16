// pnpm lesson demo 2.11：用你的迁移器、迁移文件和会话列表查询跑四幕。每次运行起一个临时的 PostgreSQL，结束时清理。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { recordQueries, startPostgres } from '@mll/lesson-kit/services';
import type * as DbModule from '../solution/src/db.ts';
import type * as MigrateModule from '../solution/src/migrate.ts';
import type * as QueriesModule from '../solution/src/queries.ts';
import * as v1 from '../solution/src/versions/v1.ts';
import * as v2 from '../solution/src/versions/v2.ts';
import * as v3 from '../solution/src/versions/v3.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const migrations = join(target, 'migrations');
const { migrateUp, migrationStatus } = (await import(
  join(target, 'src', 'migrate.ts')
)) as typeof MigrateModule;
const { createDb } = (await import(join(target, 'src', 'db.ts'))) as typeof DbModule;
const { listSessionsWithMessages } = (await import(
  join(target, 'src', 'queries.ts')
)) as typeof QueriesModule;

const describe = (error: unknown) => {
  const cause =
    error instanceof Error && error.cause instanceof Error ? `（${error.cause.message}）` : '';
  return `${error instanceof Error ? error.message : String(error)}${cause}`;
};
async function attempt(label: string, run: () => Promise<string>) {
  try {
    console.log(`   ${label}：${await run()}`);
  } catch (error) {
    console.log(`   ${label}出错：${describe(error)}`);
  }
}

console.log('正在启动临时的 PostgreSQL……');
const service = await startPostgres();
const fresh = async () => {
  const database = await service.createDatabase();
  const pool = new Pool({ connectionString: database.url });
  pool.on('error', () => {});
  return { pool, url: database.url };
};

console.log('① 你的迁移器：先看状态，执行，再执行一次');
const first = await fresh();
const status = async () =>
  (await migrationStatus(first.pool, migrations)).map((s) => `${s.id} ${s.state}`).join('，');
await attempt('执行前的状态', status);
await attempt(
  'migrateUp',
  async () => `执行了 [${(await migrateUp(first.pool, migrations)).join('、')}]`,
);
await attempt(
  '再执行一次',
  async () => `执行了 [${(await migrateUp(first.pool, migrations)).join('、')}]`,
);
await attempt('执行后的状态', status);

console.log('② 两个进程同时执行 migrateUp');
const second = await fresh();
const runner = join(here, '..', 'tests', 'fixtures', 'run-up.ts');
const children = ['进程 A', '进程 B'].map((name) => {
  const child = spawn(process.execPath, [runner, target, second.url, migrations], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  return once(child, 'exit').then(() => console.log(`   ${name}：${output.trim()}`));
});
await Promise.all(children);

console.log('③ 三步变更：每一步之后，同时在线的两版代码各写一条、再读全部');
const third = await fresh();
const files = (await readdir(migrations)).filter((f) => f.endsWith('.up.sql')).sort();
const apply = (file: string) =>
  readFile(join(migrations, file), 'utf8').then((sql) => third.pool.query(sql));
let n = 0;
const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, (n += 1))).toISOString();
const base = (id: string) => ({ id, sessionId: 'ses_1', role: 'user' as const, createdAt: at() });
const texts = (list: { parts: { type: string; text?: string; url?: string }[] | null }[]) =>
  list
    .map((m) =>
      m.parts === null ? '（parts 为空）' : m.parts.map((p) => p.text ?? `[图 ${p.url}]`).join(''),
    )
    .join('｜');
await attempt('0001', async () => {
  await apply(files[0]!);
  await third.pool.query("insert into sessions values ('ses_1', 'user_1', '演示', now(), now())");
  await v1.addMessage(third.pool, { ...base('msg_01'), content: '最早的消息' });
  return `建表，旧版 v1 写了「最早的消息」`;
});
type Version = typeof v2;
const steps: {
  label: string;
  writers: [string, Version | 'v1'][];
  readers: [string, Version | 'v1'][];
}[] = [
  {
    label: '第 ① 步之后',
    writers: [
      ['v1', 'v1'],
      ['v2', v2],
    ],
    readers: [
      ['v1', 'v1'],
      ['v2', v2],
    ],
  },
  {
    label: '第 ② 步之后',
    writers: [
      ['v2', v2],
      ['v3', v3],
    ],
    readers: [
      ['v2', v2],
      ['v3', v3],
    ],
  },
  { label: '第 ③ 步之后', writers: [['v3', v3]], readers: [['v3', v3]] },
];
for (const [index, step] of steps.entries()) {
  const file = files[index + 1];
  if (file === undefined) {
    console.log(`   ${step.label}：migrations 里还没有这一步的文件`);
    continue;
  }
  await attempt(`${step.label}（${file}）`, async () => {
    await apply(file);
    const lines: string[] = [];
    for (const [name, version] of step.writers) {
      const id = `msg_${index + 1}${name}`;
      if (version === 'v1')
        await v1.addMessage(third.pool, { ...base(id), content: `${name} 写的` });
      else
        await version.addMessage(third.pool, {
          ...base(id),
          parts: [{ type: 'text', text: `${name} 写的` }],
        });
    }
    lines.push(
      `${step.writers.map(([name]) => name).join('、')}${step.writers.length > 1 ? ' 各' : ''}写了一条`,
    );
    for (const [name, version] of step.readers) {
      const read =
        version === 'v1'
          ? (await v1.listMessages(third.pool, 'ses_1')).map((m) => m.content).join('｜')
          : texts(await version.listMessages(third.pool, 'ses_1'));
      lines.push(`${name} 读到：${read}`);
    }
    return `\n      ${lines.join('\n      ')}`;
  });
}

console.log('④ 会话列表：6 个会话，你的 listSessionsWithMessages 发了几条 SQL');
const fourth = await fresh();
await attempt('准备数据', async () => {
  await fourth.pool.query(
    await readFile(join(here, '..', 'solution', 'migrations', '0001_init.up.sql'), 'utf8'),
  );
  for (let i = 1; i <= 6; i += 1) {
    await fourth.pool.query("insert into sessions values ($1, 'user_1', $1, now(), now())", [
      `ses_${i}`,
    ]);
    await fourth.pool.query("insert into messages values ($1, $2, 'user', '你好', now())", [
      `msg_${i}`,
      `ses_${i}`,
    ]);
  }
  return '完成';
});
const recorder = recordQueries(fourth.pool);
await attempt('listSessionsWithMessages', async () => {
  const rows = await listSessionsWithMessages(createDb(fourth.pool), 'user_1');
  return `得到 ${rows.length} 个会话，发了 ${recorder.count()} 条 SQL`;
});
recorder.stop();

for (const db of [first, second, third, fourth]) await db.pool.end();
await service.stop();
