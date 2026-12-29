/**
 * 四份实现跑同样的事：启动、发起任务到收到第一段文字、50 个会话各执行一个带工具的任务、占用的内存。
 * 在仓库根目录运行：node lessons/stage-9/9-19-agent-core-java/examples/compare.mjs [node python rust java]
 * Java 要先打包，Rust 要先 cargo build --release。只看数量级：都在本机，模型是模拟的，机器忙的时候数字会变大。
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { confirmOwner } from '../../../../packages/lesson-kit/src/ports/index.ts';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';

const root = fileURLToPath(new URL('../../../../projects/agent-core/', import.meta.url));
const headers = { authorization: 'Bearer k', 'content-type': 'application/json' };
const names = process.argv.length > 2 ? process.argv.slice(2) : ['node', 'python', 'rust', 'java'];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

const llm = await startMockLlm({ port: 0 });
const rows = {};
for (const [index, name] of names.entries()) rows[name] = await measure(name, 4131 + index);
await llm.close();
console.table(rows);

async function measure(name, port) {
  const dir = join(root, name);
  const { start, startupTimeoutMs = 15_000 } = JSON.parse(
    readFileSync(join(dir, 'agent-core.json'), 'utf8'),
  );
  const data = mkdtempSync(join(tmpdir(), 'agent-core-compare-'));
  const base = `http://127.0.0.1:${port}`;
  const began = performance.now();
  // Rust 的启动命令是调试构建，比性能要用优化过的
  const args = name === 'rust' ? [...start.slice(1), '--release'] : start.slice(1);
  // 不限制时，JVM 的堆可以长到电脑内存的四分之一
  if (name === 'java') args.unshift('-Xmx512m');
  // 输出写进文件，启动不了时才显示
  const logFile = join(data, 'server.log');
  const log = openSync(logFile, 'w');
  const server = spawn(start[0], args, {
    cwd: dir,
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      API_KEYS: 'k',
      PORT: String(port),
      DB_PATH: join(data, 'agent-core.db'),
      LLM_BASE_URL: llm.baseUrl,
    },
  });
  closeSync(log);
  // 现在就开始等：进程退出之后再等 exit 事件，等不到
  const exited = new Promise((done) => server.once('exit', done));
  const failed = (reason) => {
    const tail = readFileSync(logFile, 'utf8').trim().split('\n').slice(-20).join('\n');
    return new Error(`${name} ${reason}，它的输出：\n${tail}`);
  };
  try {
    for (;;) {
      const ready = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1000) }).then(
        (r) => r.ok,
        () => false,
      );
      const code = server.exitCode ?? server.signalCode;
      if (code !== null) throw failed(`没有启动起来，已经退出（${code}）`);
      if (ready) break;
      if (performance.now() - began > startupTimeoutMs)
        throw failed(`${startupTimeoutMs / 1000} 秒内没有就绪`);
      await sleep(20);
    }
    const startup = performance.now() - began;
    // 端口固定，可能早就被别的程序占着，那样量的不是刚启动的这个服务。
    // Windows 上查不到 uv、cargo 启动的子进程，会把自己的服务当成别的程序，不检查
    if (process.platform !== 'win32') confirmOwner(port, server.pid);
    const idle = memoryOf(server.pid);
    await runMany(base, 50); // 预热：JVM 要运行一会儿才会把热点代码编译成机器码
    const first = [];
    for (let i = 0; i < 30; i += 1) first.push(await firstText(base));
    const batch = performance.now();
    for (let i = 0; i < 4; i += 1) await runMany(base, 50);
    return {
      '启动 ms': Math.round(startup),
      '第一段文字 ms': Number(median(first).toFixed(1)),
      '200 个带工具的任务 ms': Math.round(performance.now() - batch),
      '内存 MB（空闲）': idle,
      '内存 MB（跑完）': memoryOf(server.pid),
    };
  } finally {
    server.kill('SIGTERM');
    // 服务卡死时不会理会 SIGTERM，3 秒后强制结束
    const timer = setTimeout(() => killFamily(server.pid), 3000);
    await exited;
    clearTimeout(timer);
    rmSync(data, { recursive: true, force: true });
  }
}

async function createRun(base, input) {
  const response = await fetch(`${base}/v1/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ input }),
  });
  return (await response.json()).run.id;
}

/** 从发起任务到事件流里出现第一段文字。 */
async function firstText(base) {
  const began = performance.now();
  const id = await createRun(base, '你好');
  const response = await fetch(`${base}/v1/runs/${id}/events`, { headers });
  let elapsed;
  let text = '';
  for await (const chunk of response.body) {
    text += Buffer.from(chunk).toString();
    if (elapsed === undefined && text.includes('message.delta'))
      elapsed = performance.now() - began;
  }
  return elapsed;
}

/** 同时发起 count 个会话，等全部任务结束。 */
async function runMany(base, count) {
  await Promise.all(
    Array.from({ length: count }, async () => {
      const id = await createRun(base, '[[scenario:tool-auto]]');
      const response = await fetch(`${base}/v1/runs/${id}/events`, { headers });
      const text = await response.text();
      if (!text.includes('run.completed')) throw new Error(`任务没有完成：${text}`);
    }),
  );
}

/** 启动命令可能是包装（uv、cargo），取它和子孙进程里占用最多的那个。 */
function memoryOf(pid) {
  if (process.platform === 'win32') return '-';
  return Math.round(Math.max(...familyOf(pid).map(([, , rss]) => rss)) / 1024);
}

/** 强制结束启动命令和它的子孙进程：只结束 uv，它启动的服务会留下来，一直占着端口。 */
function killFamily(pid) {
  if (process.platform === 'win32') {
    // Windows 上没有 ps，用系统自带的 taskkill：/T 连子孙进程一起，/F 强制
    // 前面的 SIGTERM 在 Windows 上就是强制结束，只有它没起作用时才会走到这里
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  for (const [id] of familyOf(pid)) {
    try {
      process.kill(id, 'SIGKILL');
    } catch {
      // 刚好自己退出了
    }
  }
}

/** ps 里这个进程和它的子孙进程，每行是 [进程号, 父进程号, 占用的 KB]。 */
function familyOf(pid) {
  const table = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number));
  const family = new Set([pid]);
  for (let size = 0; size !== family.size;) {
    size = family.size;
    for (const [id, parent] of table) if (family.has(parent)) family.add(id);
  }
  return table.filter(([id]) => family.has(id));
}
