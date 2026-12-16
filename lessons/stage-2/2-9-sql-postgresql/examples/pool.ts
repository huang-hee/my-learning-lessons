// 连接和连接池：每次新建连接有多贵；借了不还会怎样；断掉的连接还回去会怎样。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/pool.ts
import { Client, Pool, type PoolClient } from 'pg';
import { startExampleDb } from './support.ts';

const db = await startExampleDb({ schema: false });
const status = (pool: Pool) =>
  `池里共 ${pool.totalCount} 条连接，空闲 ${pool.idleCount} 条，排队等连接的 ${pool.waitingCount} 个`;

// region cost
console.log('① 200 次查询：每次新建连接 vs 从连接池借');
let started = performance.now();
for (let i = 0; i < 200; i += 1) {
  const client = new Client({ connectionString: db.url });
  await client.connect();
  await client.query('SELECT 1');
  await client.end();
}
console.log(`   每次新建连接：${(performance.now() - started).toFixed(0)} 毫秒`);
started = performance.now();
for (let i = 0; i < 200; i += 1) await db.pool.query('SELECT 1');
console.log(`   从连接池借：  ${(performance.now() - started).toFixed(0)} 毫秒`);
const max = await db.pool.query<{ max_connections: string }>('SHOW max_connections');
console.log(`   这个实例最多同时接受 ${max.rows[0]!.max_connections} 条连接`);
// endregion cost

// region leak
console.log('② 连接池最多 2 条连接，出错时没把连接还回去');
const pool = new Pool({ connectionString: db.url, max: 2 });
const leaked: PoolClient[] = [];
async function leakyQuery(sql: string) {
  const client = await pool.connect();
  leaked.push(client);
  const result = await client.query(sql); // 这里抛错的话，下面的 release 不会执行
  client.release();
  leaked.splice(leaked.indexOf(client), 1);
  return result;
}
for (let i = 1; i <= 2; i += 1) {
  await leakyQuery('SELECT 1 / 0').catch(() => console.log(`   第 ${i} 次查询出错（除以零）`));
}
console.log(`   ${status(pool)}`);
const third = leakyQuery('SELECT 1');
const outcome = await Promise.race([
  third.then(() => '完成了'),
  new Promise<string>((resolve) => setTimeout(() => resolve('等了 2 秒还没借到连接'), 2000)),
]);
console.log(`   第 3 次查询：${outcome}；${status(pool)}`);
// endregion leak
for (const client of [...leaked]) client.release(); // 示例自己收拾：把借走的连接还回去
await third;
await pool.end();

// region broken
console.log('③ 连接被服务端断开，查询失败之后马上还回池里');
async function brokenThenRelease(destroy: boolean) {
  const pool = new Pool({ connectionString: db.url, max: 1 });
  pool.on('error', () => {});
  const client = await pool.connect();
  client.on('error', () => {}); // 借出期间连接断开会发 error 事件，没人监听进程会崩
  const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
  await db.pool.query('SELECT pg_terminate_backend($1)', [pid]);
  await client.query('SELECT 1').catch(() => {});
  client.release(destroy); // true：销毁这条连接，不放回池里
  const next = await pool.query('SELECT 1').then(
    () => '成功',
    (error: Error) => `失败（${error.message}）`,
  );
  console.log(`   release(${destroy})，下一个查询：${next}`);
  await pool.end();
}
await brokenThenRelease(false);
await brokenThenRelease(true);
// endregion broken

await db.close();
