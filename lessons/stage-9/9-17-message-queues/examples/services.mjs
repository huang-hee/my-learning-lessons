// 起临时的 PostgreSQL 和 Redis，返回 Spring Boot 要用的环境变量；用完调用 stop，数据一起删除。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(
  new URL('../../../../packages/lesson-kit/src/services/cli.ts', import.meta.url),
);

async function start(kind) {
  const child = spawn(process.execPath, [cli, kind], { stdio: ['pipe', 'pipe', 'pipe'] });
  // 起不来时才需要看它说了什么
  let notes = '';
  child.stderr.on('data', (chunk) => (notes += chunk));
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  const first = await Promise.race([once(lines, 'line'), exited.then(() => undefined)]);
  if (first === undefined) {
    console.error(notes);
    process.exit(child.exitCode ?? 1);
  }
  return {
    url: first[0],
    async stop() {
      child.stdin.end();
      await exited;
    },
  };
}

export async function startServices() {
  const redis = await start('redis');
  const postgres = await start('postgres');
  const url = new URL(postgres.url);
  return {
    env: {
      SPRING_DATASOURCE_URL: `jdbc:postgresql://${url.host}${url.pathname}`,
      SPRING_DATASOURCE_USERNAME: decodeURIComponent(url.username),
      SPRING_DATASOURCE_PASSWORD: decodeURIComponent(url.password),
      SPRING_DATA_REDIS_URL: redis.url,
    },
    async stop() {
      await postgres.stop();
      await redis.stop();
    },
  };
}

/** 运行一条命令，等它结束，返回退出码 */
export async function run(command, args, options) {
  const windows = process.platform === 'win32';
  const child = spawn(windows && command === 'mvn' ? 'mvn.cmd' : command, args, {
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: windows && command === 'mvn',
    ...options,
  });
  const [code] = await once(child, 'exit');
  return code ?? 1;
}
