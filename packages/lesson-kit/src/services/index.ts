import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { pullImage } from './docker.ts';
import { reclaimLeftovers } from './leftovers.ts';
import {
  DEFAULT_SOURCES,
  SPECS,
  ServiceUnavailableError,
  type ServiceKind,
  type ServiceSource,
  type SourceAttempt,
} from './shared.ts';

/**
 * 判题和示例用的临时 PostgreSQL / Redis。
 * 来源依次是：环境变量（TEST_DATABASE_URL / TEST_REDIS_URL）→ 本机安装的程序（在临时目录另起一个实例）→ Docker；
 * 都没有时抛出 ServiceUnavailableError，说明找过哪里、怎么解决。
 *
 * 服务由一个看护进程（cli.ts）启动和收尾，它靠标准输入关闭得知调用方不在了：
 * 调用方正常结束、断言失败、被 Ctrl+C、被强制结束时，服务、容器、临时目录和本次建的库都会被清理。
 * 看护进程自己被 SIGKILL 时来不及收尾，留下的由下一个看护进程按登记收回（见 leftovers.ts）。
 * 看护进程自成一个进程组，终端的 Ctrl+C 和课程命令结束判题进程组时不会把它和调用方一起打断，收尾不被中途掐掉。
 */

export {
  POSTGRES,
  REDIS,
  SPECS,
  ServiceUnavailableError,
  type ServiceSpec,
  type ServiceKind,
  type ServiceSource,
  type SourceAttempt,
} from './shared.ts';
export { detectService, type ServiceDetection } from './detect.ts';

/**
 * 下载某种服务的 Docker 镜像，用中文报告进度；失败时抛出中文说明。
 * 课程命令在判题、示例开始之前调用（detectService 返回 imageMissing 时），下载时间不算进判题限时。
 */
export async function pullServiceImage(
  kind: ServiceKind,
  options: { env?: NodeJS.ProcessEnv; note: (text: string) => void },
): Promise<void> {
  await pullImage(SPECS[kind], options.env ?? process.env, { note: options.note });
}
export {
  explain,
  recordQueries,
  type ExplainOptions,
  type PlanNode,
  type PlanSummary,
  type Queryable,
  type QueryRecorder,
  type RecordedQuery,
} from './sql.ts';

export interface StartServiceOptions {
  /** 只用这些来源，按顺序尝试；默认 ['env', 'local', 'docker'] */
  sources?: readonly ServiceSource[];
  /** 等服务就绪的最长时间，默认本机 30 秒、Docker 120 秒（不含第一次下载镜像） */
  startupTimeoutMs?: number;
  /** 看护进程的环境变量，默认 process.env；来源的环境变量和 PATH 从这里读 */
  env?: NodeJS.ProcessEnv;
}

interface ServiceBase {
  /** 连接地址 */
  readonly url: string;
  /** 实际用的来源 */
  readonly source: ServiceSource;
  /** 服务端版本，如 18.6 */
  readonly version: string;
  /** 给人看的来源说明：程序目录、镜像和容器名、外部地址（密码已隐去） */
  readonly detail: string;
  /** 看护进程的进程号 */
  readonly pid: number;
  /** 结束并清理；可以重复调用 */
  stop(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface PostgresDatabase {
  readonly name: string;
  readonly url: string;
  /** 删掉这个库（还有连接时也会强制删）；可以重复调用 */
  drop(): Promise<void>;
}

export interface PostgresService extends ServiceBase {
  /**
   * url 指向一个只给本次用的库：本机和 Docker 是临时实例的 postgres 库，外部地址是新建的随机名字的库。
   * 需要更多互不影响的库时用 createDatabase；stop 时一并删除。
   */
  createDatabase(): Promise<PostgresDatabase>;
}

export interface RedisService extends ServiceBase {
  /**
   * url 指向只给本次用的数据：本机和 Docker 是临时实例，外部地址是一个空的编号库（如 redis://host:6379/3）。
   * 外部地址下，发布订阅的频道是整个 Redis 共用的，频道名要带上随机部分。
   */
  flush(): Promise<void>;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, 'cli.ts');
/** 关掉标准输入后等看护进程收尾的最长时间；收尾本身有各自的超时，这里只防万一 */
const STOP_TIMEOUT_MS = 60_000;

/**
 * 判题里 beforeAll / afterAll 起停服务时推荐的限时（毫秒），如 beforeAll(fn, SERVICE_HOOK_TIMEOUT_MS)。
 * 覆盖本机实例 30 秒、Docker 容器 120 秒的就绪等待，并为比开发机慢几倍的线上机器留了余量；
 * 不含第一次下载镜像（课程命令在判题之前就下载好）。
 */
export const SERVICE_HOOK_TIMEOUT_MS = 180_000;

/**
 * 等 done，最多 ms 毫秒。按一秒一次的计时累加：电脑休眠时不算，醒来时不会一下子就到时间，
 * 让看护进程还没来得及收尾就被强制结束。返回是不是等到了。
 */
async function waitAwake(done: Promise<void>, ms: number): Promise<boolean> {
  let finished = false;
  void done.then(() => (finished = true));
  for (let waited = 0; !finished && waited < ms; waited += 1000) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([done, new Promise((resolve) => (timer = setTimeout(resolve, 1000)))]);
    clearTimeout(timer);
  }
  return finished;
}

/** 兜底时结束看护进程所在的整个进程组（它和它起的服务进程），不只是看护进程本身 */
function killGroup(child: ChildProcessWithoutNullStreams): void {
  try {
    if (process.platform !== 'win32' && child.pid !== undefined)
      process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

interface Ready {
  url: string;
  source: ServiceSource;
  version: string;
  detail: string;
}

interface Guard {
  ready: Ready;
  pid: number;
  request(op: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
  stop(): Promise<void>;
}

async function launch(kind: ServiceKind, options: StartServiceOptions): Promise<Guard> {
  const args = [CLI, kind, '--json', '--sources', (options.sources ?? DEFAULT_SOURCES).join(',')];
  if (options.startupTimeoutMs !== undefined) {
    args.push('--startup-timeout', String(options.startupTimeoutMs));
  }
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, args, {
    env: options.env ?? process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    // 自成进程组：Ctrl+C 和对进程组发的信号不会和调用方一起打到它，它看到标准输入关闭后从容收尾
    detached: process.platform !== 'win32',
    windowsHide: true,
  });

  // 看护进程已经不在时写它的标准输入会报 EPIPE：不让它变成没人处理的 error 事件，请求按「服务已经结束」失败
  child.stdin.on('error', () => {});
  let stderrTail = '';
  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    stderrTail = (stderrTail + text).slice(-8000);
    // 下载镜像之类的进度说明照样给使用者看
    // 判题进程的标准错误已经关闭时（如被管道截断）写入会报错，忽略，不影响收尾
    if (process.stderr.writable) process.stderr.write(text);
  });

  let exitReason: string | undefined;
  const exited = new Promise<void>((resolve) => {
    child.once('error', (error) => {
      exitReason = `无法运行看护进程：${error.message}`;
      resolve();
    });
    child.once('exit', (code, signal) => {
      exitReason = signal === null ? `退出码 ${code ?? '无'}` : `被信号 ${signal} 结束`;
      resolve();
    });
  });

  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }
  >();
  // 空闲时不拖住调用方的事件循环：判题忘了 stop 也能正常结束，看护进程随后自己收尾。
  // 子进程的管道在运行时是 net.Socket，有 ref / unref
  const pipes = [child.stdin, child.stdout, child.stderr] as unknown as Socket[];
  const updateRef = () => {
    if (pending.size > 0) {
      child.ref();
      pipes[1]!.ref();
    } else {
      child.unref();
      for (const pipe of pipes) pipe.unref();
    }
  };

  const lines = createInterface({ input: child.stdout });
  const ready = new Promise<Ready>((resolve, reject) => {
    let first = true;
    lines.on('line', (line) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      if (first) {
        first = false;
        if (typeof message['error'] === 'string') {
          const attempts = Array.isArray(message['attempts'])
            ? (message['attempts'] as SourceAttempt[])
            : [];
          reject(new ServiceUnavailableError(kind, attempts, message['error']));
        } else resolve(message as unknown as Ready);
        return;
      }
      const waiter = pending.get(Number(message['id']));
      if (waiter === undefined) return;
      pending.delete(Number(message['id']));
      updateRef();
      if (message['ok'] === true) {
        const rest = { ...message };
        delete rest['id'];
        delete rest['ok'];
        waiter.resolve(rest);
      } else {
        const reason = message['error'];
        waiter.reject(new Error(typeof reason === 'string' ? reason : '看护进程没有说明原因'));
      }
    });
    void exited.then(() => {
      if (first) {
        reject(new Error(`看护进程在服务就绪前退出了（${exitReason}）：${stderrTail.trim()}`));
      }
      for (const waiter of pending.values()) {
        waiter.reject(new Error(`服务已经结束（${exitReason}）：${stderrTail.trim()}`));
      }
      pending.clear();
    });
  });

  const readyInfo = await ready;
  updateRef();

  let stopped: Promise<void> | undefined;
  return {
    ready: readyInfo,
    pid: child.pid!,
    request(op, requestArgs = {}) {
      if (exitReason !== undefined || stopped !== undefined) {
        return Promise.reject(new Error(`服务已经结束（${exitReason ?? '调用过 stop'}）`));
      }
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        updateRef();
        child.stdin.write(`${JSON.stringify({ ...requestArgs, id, op })}\n`);
      });
    },
    stop() {
      stopped ??= (async () => {
        if (exitReason !== undefined) return;
        child.ref();
        child.stdin.end();
        if (await waitAwake(exited, STOP_TIMEOUT_MS)) return;
        killGroup(child);
        await exited;
        // 看护进程和服务一起被强制结束了，替它收尾
        await reclaimLeftovers((options.env ?? process.env)['TMPDIR']);
      })();
      return stopped;
    },
  };
}

function base(guard: Guard): ServiceBase {
  return {
    ...guard.ready,
    pid: guard.pid,
    stop: () => guard.stop(),
    [Symbol.asyncDispose]: () => guard.stop(),
  };
}

/** 起一个临时的 PostgreSQL（16 或更高）。用完调用 stop，或 `await using pg = await startPostgres()` */
export async function startPostgres(options: StartServiceOptions = {}): Promise<PostgresService> {
  const guard = await launch('postgres', options);
  return {
    ...base(guard),
    async createDatabase() {
      const created = await guard.request('createDatabase');
      const name = String(created['name']);
      let dropped: Promise<void> | undefined;
      return {
        name,
        url: String(created['url']),
        drop: () => (dropped ??= guard.request('dropDatabase', { name }).then(() => {})),
      };
    },
  };
}

/** 起一个临时的 Redis（7.2 或更高）。用完调用 stop，或 `await using redis = await startRedis()` */
export async function startRedis(options: StartServiceOptions = {}): Promise<RedisService> {
  const guard = await launch('redis', options);
  return {
    ...base(guard),
    flush: () => guard.request('flush').then(() => {}),
  };
}
