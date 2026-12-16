// 判题用的子进程：用被测代码的 migrateUp 执行一次迁移，结果以一行 JSON 打印出来。
// 参数：被测代码目录、连接地址、迁移目录；第四个参数是 any-connection 时，pool.query 每次都用一条新连接
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import type * as MigrateModule from '../../solution/src/migrate.ts';

const [targetDir, url, dir, mode] = process.argv.slice(2) as [string, string, string, string?];
const { migrateUp } = (await import(join(targetDir, 'src', 'migrate.ts'))) as typeof MigrateModule;
const pool = new Pool({ connectionString: url });
pool.on('error', () => {});
if (mode === 'any-connection') {
  // 线上的连接池同时在服务别的请求，前后两次 pool.query 不一定落在同一条连接上。
  // 这里让每次 pool.query 都用一条新连接，把这种情况固定下来；pool.connect() 借到的连接不受影响
  pool.query = (async (...args: Parameters<Client['query']>) => {
    const client = new Client({ connectionString: url });
    client.on('error', () => {});
    await client.connect();
    try {
      return await (client.query as (...a: unknown[]) => Promise<unknown>)(...args);
    } finally {
      await client.end();
    }
  }) as unknown as Pool['query'];
}
try {
  const applied = await migrateUp(pool, dir);
  console.log(JSON.stringify({ ok: true, applied }));
} catch (error) {
  const cause =
    error instanceof Error && error.cause instanceof Error ? `；原因：${error.cause.message}` : '';
  console.log(
    JSON.stringify({
      ok: false,
      error: `${error instanceof Error ? error.message : String(error)}${cause}`,
    }),
  );
  process.exitCode = 1;
} finally {
  // 被测代码借走没还的连接会让 pool.end() 一直等：最多等 2 秒，然后直接退出
  await Promise.race([pool.end(), new Promise((resolve) => setTimeout(resolve, 2000).unref())]);
  process.exit();
}
