// 模拟一个用 startPostgres / startRedis 的判题进程，测试四种结束方式下的清理。
// 用法：node service-user.ts <stop|throw|wait> <postgres,redis> [来源，如 local 或 env]
// 起好后在标准输出打印一行 JSON：每个服务的地址、看护进程号、服务进程号、数据目录、库名；
// stop：正常 stop 后退出；throw：不 stop，抛出异常退出（像断言失败）；wait：一直等，由测试发信号结束；
// forget：关掉自己的连接但忘了 stop，事件循环空了自然退出。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { createClient } from 'redis';
import { startPostgres, startRedis, type ServiceSource } from '../../src/services/index.ts';

const [mode = 'stop', kinds = 'postgres,redis', source] = process.argv.slice(2);
const sources = source === undefined ? undefined : (source.split(',') as ServiceSource[]);
const options = sources === undefined ? {} : { sources };

interface Info {
  kind: string;
  url: string;
  source: string;
  guardPid: number;
  serverPid?: number;
  dir?: string;
  database?: string;
}

const infos: Info[] = [];
const stops: (() => Promise<void>)[] = [];
const closes: (() => Promise<void>)[] = [];

for (const kind of kinds.split(',')) {
  if (kind === 'postgres') {
    const pg = await startPostgres(options);
    stops.push(() => pg.stop());
    const extra = await pg.createDatabase();
    const client = new Client({ connectionString: pg.url });
    // stop 时服务端断开还开着的连接（57P01），没有监听 error 事件的连接会让进程崩掉
    client.on('error', () => {});
    await client.connect();
    closes.push(() => client.end());
    const info: Info = {
      kind,
      url: pg.url,
      source: pg.source,
      guardPid: pg.pid,
      database: new URL(extra.url).pathname.slice(1),
    };
    if (pg.source === 'local') {
      const dir = (
        await client.query<{ dir: string }>("SELECT current_setting('data_directory') AS dir")
      ).rows[0]!.dir;
      info.dir = join(dir, '..');
      info.serverPid = Number(readFileSync(join(dir, 'postmaster.pid'), 'utf8').split('\n')[0]);
    }
    // 连接不关：模拟判题里忘了关连接池
    infos.push(info);
  } else {
    const redis = await startRedis(options);
    stops.push(() => redis.stop());
    const client = createClient({ url: redis.url });
    client.on('error', () => {});
    await client.connect();
    closes.push(() => {
      client.destroy();
      return Promise.resolve();
    });
    await client.set('mll:test-key', 'value');
    const info: Info = { kind, url: redis.url, source: redis.source, guardPid: redis.pid };
    if (redis.source === 'local') {
      const serverInfo = String(await client.info('server'));
      info.serverPid = Number(/process_id:(\d+)/.exec(serverInfo)?.[1]);
      info.dir = (await client.configGet('dir'))['dir'];
    }
    infos.push(info);
  }
}

process.stdout.write(`${JSON.stringify(infos)}\n`);

if (mode === 'stop') {
  // 和推荐的写法一样：先关自己的连接，再 stop（外部 Redis 上还有别的连接时不清空库）
  for (const close of closes) await close();
  for (const stop of stops) await stop();
  process.exit(0);
} else if (mode === 'forget') {
  for (const close of closes) await close();
} else if (mode === 'throw') {
  throw new Error('断言失败（模拟）');
} else {
  setInterval(() => {}, 1000);
}
