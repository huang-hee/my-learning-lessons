// 假的 docker 命令，给 services 的 Docker 来源做单测：本机没有在运行的 Docker，也不下载镜像。
// 支持 version、image inspect、pull、run、port、rm 这几个子命令；「容器」其实是用本机的
// postgres / redis-server 在临时目录起的后台进程，端口就是「映射出来的端口」。
// 每次调用都追加一行到 $FAKE_DOCKER_DIR/calls.jsonl，测试用它核对参数；
// 正在运行的容器在 $FAKE_DOCKER_DIR/containers/<名字>.json。
// 环境变量：FAKE_DOCKER_DOWN=1 模拟 Docker 没有运行；FAKE_DOCKER_PG_BIN、FAKE_DOCKER_REDIS_BIN 是本机程序目录。
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stateDir = process.env.FAKE_DOCKER_DIR;
if (!stateDir) {
  process.stderr.write('FAKE_DOCKER_DIR 没有设置\n');
  process.exit(2);
}
const containersDir = join(stateDir, 'containers');
mkdirSync(containersDir, { recursive: true });
// 调用方在参数前加 --：不然 node 会把参数里的 --env-file 当成自己的选项去读文件
const args = process.argv.slice(2);
if (args[0] === '--') args.shift();
appendFileSync(join(stateDir, 'calls.jsonl'), `${JSON.stringify(args)}\n`);

function down() {
  process.stderr.write(
    'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n',
  );
  process.exit(1);
}

function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function imagesFile() {
  return join(stateDir, 'images.json');
}
function images() {
  return existsSync(imagesFile()) ? JSON.parse(readFileSync(imagesFile(), 'utf8')) : [];
}

const [command, ...rest] = args;
if (process.env.FAKE_DOCKER_DOWN === '1') down();

if (command === 'version') {
  process.stdout.write('29.0.0-fake\n');
} else if (command === 'image' && rest[0] === 'inspect') {
  process.exit(images().includes(rest.at(-1)) ? 0 : 1);
} else if (command === 'pull') {
  // FAKE_DOCKER_PULL_FAIL：模拟下载失败，值就是 docker 的报错原文
  if (process.env.FAKE_DOCKER_PULL_FAIL) {
    process.stderr.write(`${process.env.FAKE_DOCKER_PULL_FAIL}\n`);
    process.exit(1);
  }
  for (const id of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb'])
    process.stdout.write(`${id}: Pulling fs layer\n`);
  for (const id of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']) process.stdout.write(`${id}: Pull complete\n`);
  writeFileSync(imagesFile(), JSON.stringify([...images(), rest[0]]));
  process.stdout.write(`Status: Downloaded newer image for ${rest[0]}\n`);
} else if (command === 'run' && process.env.FAKE_DOCKER_RUN_DELAY_MS) {
  // 模拟 docker 命令超时被结束、Docker 却在稍后才把容器建出来：另起一个后台进程延迟创建，自己一直等着
  const env = { ...process.env };
  delete env.FAKE_DOCKER_RUN_DELAY_MS;
  const later = spawn(
    process.execPath,
    [
      '-e',
      `setTimeout(() => require('node:child_process').spawnSync(process.execPath, ${JSON.stringify([fileURLToPath(import.meta.url), '--', ...args])}, { stdio: 'ignore' }), ${Number(process.env.FAKE_DOCKER_RUN_DELAY_MS)})`,
    ],
    { env, detached: true, stdio: 'ignore' },
  );
  later.unref();
  await new Promise((resolve) => setTimeout(resolve, 600_000));
} else if (command === 'run') {
  const valued = new Set(['--name', '--label', '--publish', '--env', '--env-file', '--entrypoint']);
  let name;
  const labels = [];
  const containerEnv = {};
  let index = 0;
  for (; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith('--')) break;
    if (valued.has(arg)) {
      const value = rest[index + 1];
      if (arg === '--name') name = value;
      if (arg === '--label') labels.push(value);
      if (arg === '--env-file') {
        // 和 docker 一样在运行时读文件：看护进程在 docker run 结束后就删掉它
        // 延迟创建时文件可能已经被删掉了，当作没有环境变量
        const content = existsSync(value) ? readFileSync(value, 'utf8') : '';
        for (const line of content.split('\n')) {
          const at = line.indexOf('=');
          if (at > 0) containerEnv[line.slice(0, at)] = line.slice(at + 1);
        }
      }
      index += 1;
    }
  }
  const image = rest[index];
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'fake-container-'));
  let child;
  if (image.startsWith('postgres')) {
    const bin = process.env.FAKE_DOCKER_PG_BIN;
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
    const pwfile = join(dir, 'pw');
    writeFileSync(pwfile, `${containerEnv.POSTGRES_PASSWORD ?? ''}\n`, { mode: 0o600 });
    const init = spawnSync(
      join(bin, 'initdb'),
      [
        '-D',
        join(dir, 'data'),
        '-U',
        'postgres',
        '-A',
        'scram-sha-256',
        `--pwfile=${pwfile}`,
        '--no-sync',
        '--no-instructions',
      ],
      { env, encoding: 'utf8' },
    );
    if (init.status !== 0) {
      process.stderr.write(init.stderr);
      rmSync(dir, { recursive: true, force: true });
      process.exit(125);
    }
    child = spawn(
      join(bin, 'postgres'),
      [
        '-D',
        join(dir, 'data'),
        '-p',
        String(port),
        '-c',
        'listen_addresses=127.0.0.1',
        '-c',
        'unix_socket_directories=',
      ],
      { env, detached: true, stdio: 'ignore' },
    );
  } else {
    const config = join(dir, 'redis.conf');
    writeFileSync(
      config,
      `port ${port}\nbind 127.0.0.1\nsave ""\ndir "${dir}"\nrequirepass ${containerEnv.REDIS_PASSWORD ?? ''}\n`,
      { mode: 0o600 },
    );
    child = spawn(join(process.env.FAKE_DOCKER_REDIS_BIN, 'redis-server'), [config], {
      detached: true,
      stdio: 'ignore',
    });
  }
  child.unref();
  writeFileSync(
    join(containersDir, `${name}.json`),
    JSON.stringify({ name, image, port, pid: child.pid, dir, args: rest, labels }),
  );
  process.stdout.write(`fake${child.pid}\n`);
} else if (command === 'ps') {
  // docker ps --all --quiet --filter label=<键>=<值>，或用 --format 取某个标签
  const filter = rest[rest.indexOf('--filter') + 1]?.replace(/^label=/, '');
  for (const file of readdirSync(containersDir)) {
    const container = JSON.parse(readFileSync(join(containersDir, file), 'utf8'));
    if (filter !== undefined && !container.labels.includes(filter)) continue;
    // --format '{{.ID}} {{.Label "<键>"}}'：编号后面跟这个标签的值
    const label = /\{\{\.Label "([^"]+)"\}\}/.exec(rest[rest.indexOf('--format') + 1] ?? '')?.[1];
    const value = container.labels.find((item) => item.startsWith(`${label}=`))?.split('=')[1];
    process.stdout.write(`${container.name}${label === undefined ? '' : ` ${value ?? ''}`}\n`);
  }
} else if (command === 'kill') {
  // docker kill --signal <信号> <名字>
  const file = join(containersDir, `${rest.at(-1)}.json`);
  if (existsSync(file)) {
    const container = JSON.parse(readFileSync(file, 'utf8'));
    try {
      process.kill(container.pid, `SIG${rest[rest.indexOf('--signal') + 1]}`);
    } catch {
      // 已经不在了
    }
  }
} else if (command === 'inspect') {
  const file = join(containersDir, `${rest.at(-1)}.json`);
  if (!existsSync(file)) process.exit(1);
  const container = JSON.parse(readFileSync(file, 'utf8'));
  let running = true;
  try {
    process.kill(container.pid, 0);
  } catch {
    running = false;
  }
  process.stdout.write(`${running}\n`);
} else if (command === 'port') {
  const file = join(containersDir, `${rest[0]}.json`);
  if (!existsSync(file)) {
    process.stderr.write(`Error: No such container: ${rest[0]}\n`);
    process.exit(1);
  }
  process.stdout.write(`127.0.0.1:${JSON.parse(readFileSync(file, 'utf8')).port}\n`);
} else if (command === 'rm') {
  // docker rm --force <名字>…
  for (const name of rest.filter((arg) => !arg.startsWith('--'))) {
    const file = join(containersDir, `${name}.json`);
    if (!existsSync(file)) continue;
    const container = JSON.parse(readFileSync(file, 'utf8'));
    const signal = (sig) => {
      try {
        process.kill(container.pid, sig);
        return true;
      } catch {
        return false;
      }
    };
    // 和 docker stop 一样先请它退出（postgres 用快速关闭），5 秒后强制结束；等进程真的退出再删目录
    signal(container.image.startsWith('postgres') ? 'SIGINT' : 'SIGTERM');
    for (let i = 0; i < 250 && signal(0); i += 1) {
      if (i === 249) signal('SIGKILL');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    rmSync(container.dir, { recursive: true, force: true });
    unlinkSync(file);
    process.stdout.write(`${name}\n`);
  }
} else {
  process.stderr.write(`fake docker 不支持：${args.join(' ')}\n`);
  process.exit(1);
}
