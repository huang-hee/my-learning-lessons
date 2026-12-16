import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { StartAborted, type RunningService } from './instance.ts';
import {
  DEFAULT_SOURCES,
  ServiceUnavailableError,
  sourceLabel,
  SPECS,
  type ServiceKind,
  type ServiceSource,
} from './shared.ts';
import { startService } from './start.ts';

/**
 * 起一个临时的 PostgreSQL 或 Redis，并看护到结束。startPostgres / startRedis 在子进程里运行它，
 * 其他语言的判题（Python、Java、Rust）也直接运行它：
 *
 *   node packages/lesson-kit/src/services/cli.ts postgres|redis [--json] [--sources env,local,docker] [--startup-timeout 毫秒]
 *
 * - 起好后标准输出第一行是连接地址（--json 时是 {"url","source","version","detail"}）；起不来时以退出码 3 结束，
 *   原因写到标准错误（--json 时第一行是 {"error"}）。
 * - 之后标准输入每行一个 JSON 请求 {"id", "op", …}，标准输出每行一个 JSON 回复 {"id", "ok", …}：
 *   postgres 有 createDatabase（回复 name、url）、dropDatabase（参数 name）；redis 有 flush（清空本次的数据）。
 * - 标准输入关闭、收到 SIGINT / SIGTERM / SIGHUP 时收尾后退出：停服务、删容器、删临时目录、删本次建的库。
 *   启动它的进程正常退出、被 Ctrl+C、被强制结束时，操作系统都会关掉这根管道，所以收尾不依赖对方记得调用。
 *   因此要让标准输入是一根由启动方持有的管道（Python 的 subprocess 用 stdin=PIPE），不要接 /dev/null。
 * - 服务意外退出时，标准错误写明原因，以退出码 1 结束。
 */

export const EXIT_UNAVAILABLE = 3;

function usage(): string {
  return '用法：node cli.ts <postgres|redis> [--json] [--sources env,local,docker] [--startup-timeout 毫秒]';
}

function fail(message: string, code: number): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const { values, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        sources: { type: 'string' },
        'startup-timeout': { type: 'string' },
      },
    });
  } catch (error) {
    return fail(`${error instanceof Error ? error.message : String(error)}\n${usage()}`, 2);
  }
})();

const kind = positionals[0];
if (kind !== 'postgres' && kind !== 'redis') fail(usage(), 2);
const serviceKind: ServiceKind = kind;
const spec = SPECS[serviceKind];
const json = values.json === true;

const sources = (values.sources ?? DEFAULT_SOURCES.join(','))
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item !== '');
for (const source of sources) {
  if (!(DEFAULT_SOURCES as readonly string[]).includes(source)) {
    fail(`--sources 只能是 ${DEFAULT_SOURCES.join('、')}，实际有「${source}」`, 2);
  }
}
let startupTimeoutMs: number | undefined;
if (values['startup-timeout'] !== undefined) {
  startupTimeoutMs = Number(values['startup-timeout']);
  if (!Number.isInteger(startupTimeoutMs) || startupTimeoutMs <= 0) {
    fail(`--startup-timeout 应为正整数（毫秒），实际为「${values['startup-timeout']}」`, 2);
  }
}

// 启动方已经不在时写标准输出、标准错误会报 EPIPE，忽略：收尾（停服务、删库）照常进行
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

function send(line: unknown): void {
  process.stdout.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`);
}

let service: RunningService | undefined;
let stopping = false;
let exitCode = 0;

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  // 启动还没完成时，等启动结束再收尾（见下面 startService 之后的判断）
  if (service === undefined) return;
  try {
    await service.close();
  } finally {
    process.exit(exitCode);
  }
}

// 启动期间收到信号时中止启动（等就绪、initdb、docker 命令都尽快停下，已经起来的部分照常清理）。
// 标准输入在启动期间关闭则不中止：启动完照常输出地址再收尾，`< /dev/null` 的用法靠这一点
const startup = new AbortController();
const input = createInterface({ input: process.stdin });
input.on('close', () => void shutdown());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (service === undefined) startup.abort();
    void shutdown();
  });
}

try {
  service = await startService(serviceKind, {
    sources: sources as ServiceSource[],
    env: process.env,
    ...(startupTimeoutMs === undefined ? {} : { startupTimeoutMs }),
    note: (text) => process.stderr.write(`${text}\n`),
    signal: startup.signal,
  });
} catch (error) {
  if (error instanceof StartAborted) process.exit(0);
  const message = error instanceof Error ? error.message : String(error);
  if (!json) fail(message, EXIT_UNAVAILABLE);
  // --json 时原因只写在第一行，调用方拿它抛错，不再重复写到标准错误
  send({
    error: message,
    attempts: error instanceof ServiceUnavailableError ? error.attempts : [],
  });
  process.exit(EXIT_UNAVAILABLE);
}

const running = service;
send(
  json
    ? { url: running.url, source: running.source, version: running.version, detail: running.detail }
    : running.url,
);
if (!json) {
  process.stderr.write(
    `${spec.label} ${running.version}，来源：${sourceLabel(spec, running.source)}（${running.detail}）。关闭标准输入或按 Ctrl+C 结束。\n`,
  );
}

if (stopping) {
  // 启动期间标准输入就关了（启动方已经不在，或标准输入接的是 /dev/null）：地址照样输出，然后收尾
  await running.close();
  process.exit(0);
}

void running.died?.then((reason) => {
  if (stopping) return;
  process.stderr.write(`${reason}\n`);
  exitCode = 1;
  void shutdown();
});

input.on('line', (line) => {
  if (line.trim() === '') return;
  let request: { id?: unknown; op?: unknown } & Record<string, unknown>;
  try {
    request = JSON.parse(line) as typeof request;
  } catch {
    send({ ok: false, error: `请求不是 JSON：${line}` });
    return;
  }
  const { id, op, ...args } = request;
  if (stopping) {
    send({ id, ok: false, error: '正在结束，不再处理请求' });
    return;
  }
  running.handle(String(op), args).then(
    (result) => send({ id, ok: true, ...result }),
    (error: unknown) =>
      send({ id, ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
});
