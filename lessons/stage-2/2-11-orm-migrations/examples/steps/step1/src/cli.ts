import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { migrateDown, migrateUp, migrationStatus } from './migrate.ts';

// 命令行入口：node src/cli.ts up|down|status，连接地址从环境变量 DATABASE_URL 读。
// 迁移文件在 src 旁边的 migrations 目录。

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const command = process.argv[2];
const url = process.env['DATABASE_URL'];
if (url === undefined || !['up', 'down', 'status'].includes(command ?? '')) {
  console.error('用法：DATABASE_URL=<连接地址> node src/cli.ts up|down|status');
  process.exit(2);
}

const pool = new Pool({ connectionString: url });
try {
  if (command === 'up') {
    const done = await migrateUp(pool, dir);
    console.log(done.length === 0 ? '没有要执行的迁移' : `执行了：${done.join('、')}`);
  } else if (command === 'down') {
    const id = await migrateDown(pool, dir);
    console.log(id === null ? '没有可以撤销的迁移' : `撤销了：${id}`);
  } else {
    for (const { id, state } of await migrationStatus(pool, dir))
      console.log(`${state.padEnd(8)} ${id}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (error instanceof Error && error.cause instanceof Error)
    console.error(`原因：${error.cause.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
