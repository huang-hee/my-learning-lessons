// 假的 docker 命令，给 services 的 Docker 来源做单测：本机没有在运行的 Docker，也不下载镜像。
// 支持 version、image inspect、pull、run、port、rm 这几个子命令；「容器」其实是用本机的
// postgres / redis-server 在临时目录起的后台进程，端口就是「映射出来的端口」。
// 每次调用都追加一行到 $FAKE_DOCKER_DIR/calls.jsonl，测试用它核对参数；
// 正在运行的容器在 $FAKE_DOCKER_DIR/containers/<名字>.json。
// 环境变量：FAKE_DOCKER_DOWN=1 模拟 Docker 没有运行；FAKE_DOCKER_PG_BIN、FAKE_DOCKER_REDIS_BIN 是本机程序目录。
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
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

const stateDir = process.env.FAKE_DOCKER_DIR;
if (!stateDir) {
  process.stderr.write('FAKE_DOCKER_DIR 没有设置\n');
  process.exit(2);
}
const containersDir = join(stateDir, 'containers');
mkdirSync(containersDir, { recursive: true });
const args = process.argv.slice(2);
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
  writeFileSync(imagesFile(), JSON.stringify([...images(), rest[0]]));
  process.stdout.write(`${rest[0]}: Pulled (fake)\n`);
} else if (command === 'run') {
  const valued = new Set(['--name', '--label', '--publish', '--env']);
  let name;
  let index = 0;
  for (; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith('--')) break;
    if (valued.has(arg)) {
      if (arg === '--name') name = rest[index + 1];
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
    const init = spawnSync(
      join(bin, 'initdb'),
      ['-D', join(dir, 'data'), '-U', 'postgres', '-A', 'trust', '--no-sync', '--no-instructions'],
      { env, encoding: 'utf8' },
    );
    if (init.status !== 0) {
      process.stderr.write(init.stderr);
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
    child = spawn(
      join(process.env.FAKE_DOCKER_REDIS_BIN, 'redis-server'),
      ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--dir', dir],
      { detached: true, stdio: 'ignore' },
    );
  }
  child.unref();
  writeFileSync(
    join(containersDir, `${name}.json`),
    JSON.stringify({ name, image, port, pid: child.pid, dir, args: rest }),
  );
  process.stdout.write(`fake${child.pid}\n`);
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
  const name = rest.at(-1);
  const file = join(containersDir, `${name}.json`);
  if (existsSync(file)) {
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
  }
  process.stdout.write(`${name}\n`);
} else {
  process.stderr.write(`fake docker 不支持：${args.join(' ')}\n`);
  process.exit(1);
}
