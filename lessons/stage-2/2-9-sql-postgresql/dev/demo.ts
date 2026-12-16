// pnpm lesson demo 2.9：起一个临时的 PostgreSQL，用你的 schema.sql 建表、灌入示例数据，
// 再用你的 listWithLastMessage 列出会话，最后打印连接地址，按 Ctrl+C 结束并清理。
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';
import type * as RepositoryModule from '../solution/src/pg-session-repository.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

console.log('正在启动临时的 PostgreSQL……');
const service = await startPostgres();
const pool = new Pool({ connectionString: service.url });
pool.on('error', () => {});

async function shutdown(code: number) {
  await pool.end().catch(() => {});
  await service.stop();
  console.log('已停止实例，临时数据已删除。');
  process.exit(code);
}
process.once('SIGINT', () => void shutdown(0));
process.once('SIGTERM', () => void shutdown(0));

console.log(`① 用 ${join(target, 'schema.sql')} 建表`);
try {
  await pool.query(await readFile(join(target, 'schema.sql'), 'utf8'));
  await pool.query(await readFile(join(here, 'seed.sql'), 'utf8'));
  console.log('   建表成功，灌入了 3 个用户、7 个会话、16 条消息');
} catch (error) {
  console.log(`   失败：${describe(error)}`);
  await shutdown(1);
}

console.log('② 用 listWithLastMessage 列出 user_1 的会话（按最近活跃）');
try {
  const { createPgSessionRepository } = (await import(
    join(target, 'src', 'pg-session-repository.ts')
  )) as typeof RepositoryModule;
  const listed = await createPgSessionRepository(pool).listWithLastMessage('user_1', 10);
  for (const { session, lastMessage } of listed) {
    const last =
      lastMessage === null ? '（还没有消息）' : `${lastMessage.createdAt} ${lastMessage.content}`;
    console.log(`   ${session.title.padEnd(12, '　')} 最后一条：${last}`);
  }
} catch (error) {
  console.log(`   失败：${describe(error)}`);
}

console.log(`③ 实例在运行（PostgreSQL ${service.version}），连接地址：`);
console.log(`   ${service.url}`);
console.log('   地址里的密码和端口每次启动都不同。在另一个终端里试 SQL：');
console.log(
  `   node lessons/stage-2/2-9-sql-postgresql/examples/sql.ts '${service.url}' 'SELECT * FROM sessions'`,
);
console.log("   装了 psql 的话也可以：psql '<上面的地址>'");
console.log('按 Ctrl+C 结束，实例和数据会一起删除。');
setInterval(() => {}, 1 << 30);
