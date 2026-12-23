# @mll/lesson-kit

课程的判题测试和示例共用的工具，八个入口：

| 入口                         | 给谁用                                                         | 作用                                                        |
| ---------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------- |
| `@mll/lesson-kit/types`      | 0.3、R.1、R.2 的判题                                           | 判类型：在内存里检查学习者的文件和一组类型断言              |
| `@mll/lesson-kit/fake-agent` | 1.9～1.14 的判题                                               | 进程内的假 Agent 服务，测试脚本逐个放出事件、制造断线和错误 |
| `@mll/lesson-kit/vite-agent` | 1.10、1.11、1.14 的示例页                                      | Vite 插件：启动 Agent 服务作为后端，转发页面的 `/v1/*`      |
| `@mll/lesson-kit/services`   | 2.9～2.14、2.20 的判题和示例；其他语言课程的判题通过命令行使用 | 临时的 PostgreSQL 和 Redis，以及断言 SQL 的小工具           |
| `@mll/lesson-kit/ports`      | 要先选端口再启动进程的判题和示例                               | 选端口、确认连上的是自己的进程、端口被占时换一个再试        |
| `@mll/lesson-kit/waiting`    | 要等被测代码给出结果的判题                                     | 限时等待，超时的说明里写出等的是什么                        |
| `@mll/lesson-kit/unsupported`| 有要求在某个系统上没法检查的判题                               | 跳过用例并写明原因，判题结果里列为「这个系统上不检查」      |
| `@mll/lesson-kit/crash`      | 启动被测服务的判题（两份契约测试）                             | 服务中途自己退出时说清退出码、正在判哪一条和最后的输出      |

要用它的课程，在课程的 `package.json` 的 `devDependencies` 里手动加 `"@mll/lesson-kit": "workspace:*"` 再运行 `pnpm install`（`pnpm new:lesson` 生成的骨架不会自动加），以 `.ts` 源码直接导入。

## ports：启动服务用的端口

服务只监听 `127.0.0.1`，连的时候也写 `127.0.0.1`，不写 `localhost`。在判题进程里 `server.listen(0, '127.0.0.1')` 就够了，不会撞端口。要先选好端口再启动别的进程时：

```ts
import { confirmOwner, PortTakenError, withFreePort } from '@mll/lesson-kit/ports';

const server = await withFreePort(async (port) => {
  const child = spawn('node', ['server.ts'], { env: { ...process.env, PORT: String(port) } });
  await ready(child, port); // 自己写：等就绪接口有回应；端口被占时抛出 PortTakenError
  confirmOwner(port, child.pid!); // 监听这个端口的不是它，也抛出 PortTakenError
  return child;
});
```

- `withFreePort` 遇到 `PortTakenError` 就换一个端口重来，一共 3 次，都不行时按判题环境的问题报告。回调抛出之前要自己结束已经启动的进程。
- `confirmOwner` 用 `lsof`（Windows 用 `netstat`）查是谁在监听，它启动的后代进程也算（Windows 只认它自己）。没有 `lsof` 时不检查。
- `diagnosePort(端口, 服务的输出)`：服务没有就绪、停掉以后，区分端口真的被别的程序占着（`taken`），还是服务没有用给它的端口（`unused`，这是练习代码的问题，说明用 `wrongPortNote`）。
- `environmentProblem(说明)`：问题出在这台电脑上，整次判题没有结论，判题命令会自动再判一次。

## waiting、unsupported：超时和跳过时说清原因

```ts
import { unsupportedWhen } from '@mll/lesson-kit/unsupported';
import { waitingFor } from '@mll/lesson-kit/waiting';

const itWithSignals = unsupportedWhen(it, process.platform === 'win32', 'Windows 没有 SIGTERM');

itWithSignals('收到 SIGTERM 后退出', async () => {
  // 超时时说明写成「判题等了 5 秒没有等到响应头：先返回流式响应，再逐片读模型」
  const response = await waitingFor(
    '响应头：先返回流式响应，再逐片读模型',
    (signal) => fetch(url, { signal }),
    5,
  );
});
```

## crash：被测服务中途退出

启动服务以后建一个 `CrashWatch`，判题自己要结束服务之前调用 `expectExit()`。请求失败时先 `await watch.throwIfExited()`：服务确实退出了就抛出说明，还在运行时正常返回，由调用方报告请求失败的原因。

## types：判类型

```ts
export const LEARNER_MODULE = 'learner';

export type TypeAssertion =
  | { requirement: string; code: string; expect: 'compiles' } // 应当能通过类型检查
  | {
      requirement: string;
      code: string;
      expect: 'error'; // 应当报类型错误
      line: number; // 错误应当出现在断言代码的第几行（从 1 开始），只认这一行的诊断
      errorIncludes?: string; // 再要求报错信息里包含这段文字
    };
// requirement：要求描述，即判题输出里的用例名
// code：断言代码，用 import { … } from 'learner' 引用学习者文件的导出

export function lineOf(code: string, text: string): number; // 断言代码里第一处包含 text 的行号

export interface TypeCheckOptions {
  learnerFile: string; // 学习者的文件
  assertions: readonly TypeAssertion[];
  compilerOptions?: ts.CompilerOptions; // 覆盖默认选项（默认 strict、nodenext，与 tsconfig.base.json 一致）
  displayRoot?: string; // 诊断里的路径相对它显示，默认是学习者文件所在目录
}

export interface TypeDiagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
}
export interface AssertionResult {
  requirement: string;
  passed: boolean;
  message?: string; // 说明
  expected?: string; // 期望
  actual?: string; // 实际
}
export interface TypeCheckReport {
  learnerErrors: TypeDiagnostic[]; // 学习者文件自身的类型错误，带文件和行号
  results: AssertionResult[];
}

export function checkTypes(options: TypeCheckOptions): TypeCheckReport;
export function assertNoLearnerErrors(report: TypeCheckReport): void; // 有自身错误时抛错，带文件和行号
export function assertTypeResult(result: AssertionResult): void; // 没通过时抛出「说明 / 期望 / 实际」三段
export function formatFailure(result: AssertionResult): string;
```

- 一次 `checkTypes` 只建一个 TypeScript 程序：每条断言是一个只在内存里的文件，按文件把诊断分给各条断言。在测试文件顶层调用一次，各条用例读同一份结果。
- 断言代码里的 `'learner'` 指向学习者的文件，其余导入照常解析。只能用具名导入（`import { a, type B } from 'learner'`）：命名空间导入（`import * as L`）、默认导入会让漏导出变成普通的类型错误、被「应当报错」误判为通过，`checkTypes` 遇到时直接抛错。
- 「应当报错」只用来检查用法被拒绝，不能用来检查「某个名字不应导出」：没导出时报的是「没有导出 X」，判为不通过。
- 「应当报错」的断言写成正常代码，不写 `@ts-expect-error`，并用 `line` 指定错误应当出现在哪一行（一般写 `lineOf(code, '那一行的特征文字')`）：那一行没报错时判为不通过，别的行报错不算。
- 学习者漏了导出（或名字写错）时，两种断言都判为不通过，说明是「你的文件没有导出 X」，不会被当成「报错了」。
- 断言代码自身写错（语法错误、找不到名字）时，`checkTypes` 直接抛错：这是判题测试的问题，用参考答案跑一遍就会发现。

```ts
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { assertNoLearnerErrors, assertTypeResult, checkTypes } from '@mll/lesson-kit/types';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const report = checkTypes({
  learnerFile: join(target, 'src', 'narrow.ts'),
  assertions: [
    {
      requirement: 'isString 能把 unknown 收窄成 string',
      expect: 'compiles',
      code: `import { isString } from 'learner';
declare const value: unknown;
if (isString(value)) { const text: string = value; void text; }`,
    },
    {
      requirement: 'isString 只接受一个参数',
      expect: 'error',
      line: 2,
      code: `import { isString } from 'learner';\nisString('a', 'b');`,
    },
  ],
});

test('文件本身能通过类型检查', () => assertNoLearnerErrors(report));
for (const result of report.results) {
  test(result.requirement, () => assertTypeResult(result));
}
```

## fake-agent：假 Agent 服务

接口、状态码和事件格式严格按 `projects/agent-core/spec/`。任务怎么执行由测试脚本决定；发出的任务、事件、消息和错误响应都用规格的 JSON Schema 校验，脚本写错（字段名、类型、错误码）会直接抛错。

```ts
export function startFakeAgent(options?: {
  apiKey?: string; // 默认 test-key
  heartbeatMs?: number; // 不设时不发心跳
  autoStart?: boolean; // 创建后立即写入 run.started，默认 false
}): Promise<FakeAgent>;

export interface FakeAgent {
  readonly url: string; // 如 http://127.0.0.1:52345，不带 /v1
  readonly apiKey: string;
  readonly requests: readonly RecordedRequest[]; // { method, path, headers（小写名）, body }
  readonly runs: readonly FakeRun[];
  openConnections(): number; // 当前打开的事件流连接数
  nextRun(timeoutMs?: number): Promise<FakeRun>; // 等下一个通过 POST /v1/runs 创建的任务
  createRun(input: string, sessionId?: string): FakeRun; // 不经过 HTTP 直接造任务
  respondNext(route: RouteName, reply: ScriptedReply): void;
  messages(sessionId: string): readonly Message[];
  close(): Promise<void>;
}

// route：'createRun' | 'getRun' | 'events' | 'approve' | 'cancel' | 'messages'
// reply：{ delayMs?, status?, code?, message?, details?, times? }
//   每个接口一个队列：多次调用按顺序排队，请求逐个消费，每个脚本生效 times 次（默认 1）
//   只给 delayMs：延迟后正常处理；给了 status：直接返回这个状态码，4xx、5xx 带错误响应体，其余（如 204）不带
//   code 没给时按接口和状态码推断：400 在 events 上是 invalid_cursor、其余是 invalid_request；
//   409 在 createRun 上是 session_busy、在 approve 上是 run_not_waiting_approval；422 是 invalid_tool_arguments

export interface FakeRun {
  readonly id: string;
  readonly sessionId: string;
  readonly input: string;
  readonly status: RunStatus;
  readonly events: readonly AgentEvent[];
  readonly decisions: readonly Decision[]; // 收到的 approve / reject
  snapshot(): Run;
  emit(type: EventType, data?: Record<string, unknown>): AgentEvent; // 任意事件
  start(): AgentEvent;
  delta(text: string): AgentEvent; // 同一条回复的多段共用 message_id
  endMessage(): AgentEvent; // message.completed，并写一条 assistant 消息
  requestTool(name: string, args: Record<string, unknown> | null): string; // 返回 call_id
  requireApproval(name: string, args: Record<string, unknown>): string; // 返回 call_id
  toolCompleted(callId: string, result: Record<string, unknown>): AgentEvent;
  toolFailed(callId: string, code: string, message?: string): AgentEvent;
  complete(output?: string): AgentEvent; // output 默认是最后一条回复
  fail(code: string, message?: string, details?: Record<string, unknown>): AgentEvent;
  cancel(): AgentEvent;
  cutAfter(seq: number): void; // 发出序号为 seq 的事件后断开当时的连接（只断一次）
  disconnect(): void; // 立即断开这个任务的全部连接
  redeliver(seq: number): void; // 把某个事件再发一遍（重复投递，序号不变）
  skipDelivery(seq: number): void; // 序号为 seq 的事件只持久化、不推给当时的连接（只跳过一次），制造序号缺口；不能跳过终态事件（放出时抛错），也不能跳过已经放出的
}
```

服务端自动处理的部分（与规格一致）：

- 鉴权：`/v1/*` 要带 `Authorization: Bearer <apiKey>`（方案名不区分大小写，后面只认空格），否则 401 并带 `WWW-Authenticate: Bearer`；`OPTIONS` 免鉴权返回 204。假服务不带任何跨域响应头，只适合在 Node 里（Vitest、jsdom）调用，浏览器里跨源调用它不适用。路径按段匹配，末尾斜杠不影响，与 Node 参考实现一致。
- 发起任务：校验请求体（400 `invalid_request`，`details.fields` 的列法与 Node 参考实现一致：请求体整体不对只报 `body`，再看 `Idempotency-Key`，再看各字段）、`Idempotency-Key`（同内容 200、不同内容 409）、会话不存在 404、会话忙 409 `session_busy`；返回 201 的 `queued` 快照，并写入 `user` 消息。
- 事件流：`id` 是序号；游标取 `Last-Event-ID`，没有时取 `after`；不合法或超过 `last_seq` 时 400 `invalid_cursor`；任务已结束且游标到头时 204；先补发再接实时事件，发出终态事件后关闭连接。
- 确认：按规格的顺序返回 404、400（按出错字段分别列出 `body`、`decision`、`arguments`）、200（相同决定）、409 `approval_conflict`、409 `run_not_waiting_approval`、422 `invalid_tool_arguments`；approve 带的参数按 `tools.schema.json` 里这个工具的参数 Schema 校验，`details.fields` 先列多出来的字段、再按 Schema 的顺序列不合法或缺少的字段；不认识的工具名不校验。成功时写入 `tool.approval_resolved`，任务回到 `running`。
- 断线：`cutAfter` 决定断开的那一刻就不再往这条连接写，同步紧接着放出的事件、补发中后面的事件都不会发出去；连接结束后再 `redeliver`、心跳到点都不会出错。
- `steps`：没有 `run.started` 时为 0。
- 取消：未结束的写入 `run.cancelled`；已结束的不变，都返回 200。
- 消息：`message.completed` 写 `assistant` 消息，`tool.completed`、`tool.failed` 写 `tool` 消息。

```ts
import { afterEach, expect, test } from 'vitest';
import { startFakeAgent, type FakeAgent } from '@mll/lesson-kit/fake-agent';

let agent: FakeAgent;
afterEach(() => agent.close());

test('断线后带 Last-Event-ID 续传，不重复显示', async () => {
  agent = await startFakeAgent();
  // 把 agent.url、agent.apiKey 交给学习者的客户端，然后让它发起任务
  const run = await agent.nextRun();
  run.cutAfter(2);
  run.start();
  run.delta('你');
  // ……等客户端重连
  expect(agent.requests.at(-1)?.headers['last-event-id']).toBe('2');
  run.delta('好');
  run.endMessage();
  run.complete();
});
```

## vite-agent：示例页的后端

```ts
export interface AgentBackendOptions {
  apiKey?: string; // 默认 demo-key，转发时自动带上
  serviceDir?: string; // 默认 projects/agent-core/node
  llmBaseUrl?: string; // 默认取 LLM_BASE_URL，没有时 http://127.0.0.1:4010/v1
  env?: Record<string, string>; // 额外传给后端的环境变量
  startupTimeoutMs?: number; // 默认 15 秒
  onUnexpectedExit?: (message: string) => void; // 后端运行中意外退出时调用；插件里默认打印到 Vite 的终端
}
export interface AgentBackend {
  url: string;
  apiKey: string;
  servicePid: number;
  stop(): Promise<void>;
}
export function agentBackend(options?: AgentBackendOptions): Plugin<AgentBackendApi>;
export function startAgentBackend(options?: AgentBackendOptions): Promise<AgentBackend>;
export interface AgentBackendApi {
  backend(): Promise<AgentBackend> | undefined;
}
```

- 后端用临时数据文件和随机端口，启动后等 `/healthz` 就绪；页面的 `/v1/*` 转发过去并补上 `Authorization`，事件流边收边转、不缓冲；页面断开时一并断开发给后端的请求。
- 只转发同源页面发来的请求：带了 `Origin` 而不是这个开发服务器自己、或浏览器标明跨站的，返回 403；转发的响应去掉 `Access-Control-*` 头。
- 后端由一个看护进程启动，靠标准输入关闭来结束：Vite 正常退出、Ctrl+C、被强制结束时，后端都会结束，临时数据目录在服务退出后由看护进程删除。`stop()` 先关掉看护进程的标准输入让它自己收尾，8 秒内没结束才强制结束。
- 后端运行中意外退出时，在终端说明退出码和最后的输出；端口在查到和监听之间被抢走时换一个端口重试一次。
- 模型用 `pnpm lesson demo` 启动的模拟模型（`lesson.json` 里 `demo.needsMockLlm` 为 `true`），它会设置 `LLM_BASE_URL`。

```ts
// dev/vite.config.ts
import react from '@vitejs/plugin-react';
import { agentBackend } from '@mll/lesson-kit/vite-agent';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), agentBackend()],
});
```

页面里直接请求相对路径，不带密钥：

```ts
const response = await fetch('/v1/runs', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ input: '你好' }),
});
```

## services：临时的 PostgreSQL 和 Redis

```ts
export interface StartServiceOptions {
  sources?: readonly ('env' | 'local' | 'docker')[]; // 只用这些来源，按顺序尝试；默认 ['env', 'local', 'docker']
  startupTimeoutMs?: number; // 等就绪的最长时间，默认本机 30 秒、Docker 120 秒（不含第一次下载镜像）
  env?: NodeJS.ProcessEnv; // 来源的环境变量和 PATH 从这里读，默认 process.env
}

interface ServiceBase {
  readonly url: string;
  readonly source: 'env' | 'local' | 'docker'; // 实际用的来源
  readonly version: string; // 服务端版本，如 18.6
  readonly detail: string; // 程序目录、镜像和容器名、外部地址（密码已隐去）
  readonly pid: number; // 看护进程的进程号
  stop(): Promise<void>; // 结束并清理；可以重复调用
  [Symbol.asyncDispose](): Promise<void>; // 支持 await using
}

export interface PostgresService extends ServiceBase {
  createDatabase(): Promise<{ readonly name: string; readonly url: string; drop(): Promise<void> }>;
}
export interface RedisService extends ServiceBase {
  flush(): Promise<void>; // 清空本次的数据
}

export function startPostgres(options?: StartServiceOptions): Promise<PostgresService>;
export function startRedis(options?: StartServiceOptions): Promise<RedisService>;

// beforeAll / afterAll 起停服务时推荐的限时：180 秒，不含第一次下载镜像
export const SERVICE_HOOK_TIMEOUT_MS: number;

// 下载 Docker 镜像，中文进度写给 note；失败时抛出中文说明。课程命令在判题之前调用
export function pullServiceImage(
  kind: 'postgres' | 'redis',
  options: { env?: NodeJS.ProcessEnv; note: (text: string) => void },
): Promise<void>;

// 只看会用哪一种来源，不真的启动：pnpm lesson doctor 和课程命令的事先检查用；
// 返回 ok、source、version、detail、note，Docker 来源镜像还不在本机时 imageMissing 为 true
export function detectService(
  kind: 'postgres' | 'redis',
  options?: { env?: NodeJS.ProcessEnv; sources?: readonly ('env' | 'local' | 'docker')[] },
): Promise<ServiceDetection>;

// 都没有可用来源时抛出；message 写清找过哪些地方、为什么不行、三种办法和官方安装页
export class ServiceUnavailableError extends Error {
  readonly kind: 'postgres' | 'redis';
  readonly attempts: readonly { source: string; where: string; outcome: string }[];
}
```

来源按顺序找，用第一个可用的：

| 来源     | PostgreSQL                                                                                                                          | Redis                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 环境变量 | `TEST_DATABASE_URL`：每次新建 `mll_test_<随机>` 库，结束时删掉（还有连接时用 `WITH (FORCE)`），别的库不动；用户要有 `CREATEDB` 权限 | `TEST_REDIS_URL`：每次占用一个空的、没有别的程序连着的编号库（1 号起），结束时清空它 |
| 本机程序 | `initdb` 到系统临时目录，随机密码（`scram-sha-256`），只监听 `127.0.0.1` 的空闲端口、不开 Unix 套接字，`fsync` 等落盘等待关掉       | `redis-server` 随机密码（`requirepass`），只监听 `127.0.0.1` 的空闲端口，不落盘      |
| Docker   | `postgres:18-alpine` 临时容器，随机密码                                                                                             | `redis:8-alpine` 临时容器，随机密码                                                  |

- 本机和 Docker 来源的地址里带着随机密码（如 `postgres://postgres:<密码>@127.0.0.1:54321/postgres`、`redis://:<密码>@127.0.0.1:6380`）：同一台机器上的其他用户也连得到 `127.0.0.1`。密码经由只有自己能读的文件交给 `initdb`、`redis-server` 和容器（`--env-file`），不出现在任何进程的命令行参数里。直接用 `url` 连接即可，不要拆出主机和端口另拼地址。
- 版本下限：PostgreSQL 16（按 `server_version_num` 比较）、Redis 7.2。本机的程序低于下限时跳过、换下一个来源；环境变量给的地址低于下限时报错。Redis 的下限来自课程用的 node-redis 6.x 的[支持范围](https://github.com/redis/node-redis#supported-redis-versions)（7.2 起）；PostgreSQL 的下限是课文的运行输出、执行计划和报错信息要对得上的版本，课程用到的功能（`LATERAL`、窗口函数、`jsonb`、`gen_random_uuid()`、`FOR UPDATE SKIP LOCKED`、`DROP DATABASE … WITH (FORCE)`）在 13 就都有了。
- 环境变量是使用者明确指定的：设置了却用不了（连不上、版本低、没权限、写法不支持）时直接报错，不悄悄换成别的来源。
- `TEST_DATABASE_URL` 支持 pg 认的 `postgres://` 写法，包括 `new URL` 解析不了的套接字写法 `postgres://用户@/postgres?host=/var/run/postgresql`：新库的地址只替换路径里的库名，其余原样保留。其他写法（如 `socket:`、在查询参数里写库名）在连接和建库之前就报错，说明要改成什么。建库之后任何一步失败都会把库删掉；报错按错误码区分，只有 `42501` 才说缺 `CREATEDB`。
- 本机程序先查 PATH 上的目录，再按顺序查各系统的常见安装位置：Homebrew 的 `opt/postgresql@<版本>/bin`（带版本号的 formula 默认不链接进 PATH）、Postgres.app、`/Library/PostgreSQL/<版本>/bin`、Debian/Ubuntu 的 `/usr/lib/postgresql/<版本>/bin`、RHEL 系的 `/usr/pgsql-<版本>/bin`、Windows 的 `Program Files\PostgreSQL\<版本>\bin`，取第一个版本够用的；同一处有多个版本目录时版本号大的先查，同一套程序经由链接出现在几处只看一次。设置环境变量 `MLL_SERVICES_COMMON_DIRS` 可以替换常见安装位置（按 PATH 的分隔符分开，空字符串表示不查），用来在开发机上模拟没装某个程序的环境。
- PostgreSQL 统一用 `C` 区域（`LC_ALL=C`、`--locale=C`、UTF8 编码）：排序结果在各系统上一致、报错信息是英文原文；macOS 上 PostgreSQL 18 不设 `LC_ALL` 时启动失败（`postmaster became multithreaded during startup`）。
- Docker 只用已经在运行的：不启动 Docker Desktop。镜像不在本机时，`pnpm lesson test` / `demo` 在判题和示例开始之前先下载（`pullServiceImage`），用中文报告已完成几层、用了多久，下载时间不算进判题的限时；下载失败时说明原因和下一步（限流、网络或代理、磁盘空间）。直接运行判题时由 `startPostgres` / `startRedis` 下载。容器带 `--rm` 和 `mll-lesson-kit` 标签，端口只映射到 `127.0.0.1` 的随机端口；结束时删除，`docker run` 超时后 Docker 才建出来的容器也会按标签反复清理、删掉。
- 建库、清空之前核对连上的确实是这次起的实例（PostgreSQL 看数据目录，Redis 看 `run_id`），端口在查到和监听之间被别的程序占了时换端口重试。
- 外部 Redis 为什么用编号库而不用键名前缀：键名由学习者的代码决定，判题没法强制加前缀；编号库不需要学习者配合。占用规则：用名字带 `mll-lesson-kit:` 的连接 `SELECT` 这个库，先只读地看 `CLIENT LIST` 和 `DBSIZE`——这个库上有别的判题的 `mll-lesson-kit:owner:…` 连接、有任何不是本工具的连接（如学习者自己的程序，哪怕库是空的）、或库里有键，都不碰；都没有才 `SET mll-lesson-kit:allocating <随机值> NX PX 10000` 抢判断权（抢不到说明别的判题正在判断这个库，换下一个），拿到后再核对一遍，把自己的连接改名为 owner、删掉锁。占用靠这条连接维持，看护进程不在了、连接断开，占用自然解除。0 号库不用；需要允许 `DBSIZE`、`SET`、`EVAL`、`CLIENT LIST`、`CLIENT SETNAME`；Redis Cluster 只有 0 号库，不能这样用。
- 外部 Redis 收尾时先等别的连接断开（最多 1.5 秒）；还有不是本工具的连接时不清空这个库，在标准错误里写明还有哪些连接、留下了几个键，这个库以后也不会再被占用。判题要先关掉自己的连接再 `stop()`。`flush()` 在判题进行中调用，判题和被测代码自己的连接本来就连着，没法和别的程序区分，它照常清空。**给判题用的 Redis 不要同时放自己的数据**：占用时和收尾时都会核对，但占用期间别的程序连上来写的数据，判题里的 `flush()` 会一起清掉。
- 编号库隔不开整个 Redis 共用的东西：发布订阅的频道（[Redis 文档](https://redis.io/docs/latest/develop/pubsub/#database--scoping)：发布订阅和库编号无关，在 10 号库发布、1 号库的订阅者也收得到）、`FLUSHALL`、`CONFIG SET`、脚本缓存。用到发布订阅的判题，频道名要带随机部分；判题不要调用 `FLUSHALL`，用 `flush()`。本机和 Docker 来源是独立实例，没有这些限制。

清理：服务由看护进程 `cli.ts` 启动，它靠标准输入关闭得知调用方不在了。判题正常 `stop`、断言失败没 `stop` 就退出、忘了 `stop`、被 Ctrl+C、被强制结束（包括课程命令超时结束整个进程组）时，进程、容器、临时目录、本次建的库都会被清理，占用的编号库会被清空。看护进程自成一个进程组：终端的 Ctrl+C 和对进程组发的信号不会和调用方一起打到它，它从容收尾；空闲时不拖住调用方的事件循环；`stop()` 等 60 秒还没结束时结束它所在的整个进程组。启动期间看护进程收到 SIGINT / SIGTERM 时不等启动完，`initdb`、等就绪、`docker` 命令都马上停下，已经起来的部分照常清理。

收尾时先让连接自己断开：本机 PostgreSQL 先「智能关闭」（`SIGTERM`），1.5 秒后还有连接才「快速关闭」（`SIGINT`），再不行「立即关闭」（`SIGQUIT`）；Docker 容器同样先发 `SIGTERM` 再删除；外部地址先不带 `FORCE` 删库，1.5 秒后还有连接才 `WITH (FORCE)`。pg 的 `Pool.end()` 不等连接真正关闭就返回，这样做之后 `await pool.end()` 紧接着 `stop()` 不会让连接收到「服务端断开」（`57P01`）的报错；忘了关连接池的，收尾多等 1.5 秒，连接池会收到这个报错，没有监听 `error` 事件时测试进程会崩掉。

外部地址上留下的库用 `DROP DATABASE "mll_test_…"` 删除，编号库用 `redis-cli -n <编号> FLUSHDB` 清空。

```ts
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  SERVICE_HOOK_TIMEOUT_MS,
  startPostgres,
  type PostgresService,
} from '@mll/lesson-kit/services';

let pg: PostgresService;
let pool: Pool;
// 起服务要等进程就绪，线上机器比开发机慢几倍：钩子用推荐的限时，不用 Vitest 默认的 10 秒
beforeAll(async () => {
  pg = await startPostgres(); // 每个判题文件一个，互不影响
  pool = new Pool({ connectionString: pg.url });
}, SERVICE_HOOK_TIMEOUT_MS);
// 先关连接池再 stop：stop 会断开还开着的连接，没有监听 error 事件的连接池会让测试进程崩掉
afterAll(async () => {
  await pool?.end();
  await pg?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

test('……', async () => {
  const db = await pg.createDatabase(); // 一条用例要一个全新的库时
  // ……
  await db.drop();
});
```

### 残留怎样收回

看护进程自己被 `SIGKILL` 时来不及收尾：编辑器停止任务、编程工具结束超时的命令会从最深的子进程开始结束整棵进程树，`killall node`、内存不足也会。所以每个临时目录（`mll-postgres-*`、`mll-redis-*`、`mll-docker-env-*`、vite-agent 的 `agent-backend-*`）里都有一份登记 `owner.json`：看护进程号、服务进程号、PostgreSQL 的共享内存键。下一个看护进程启动时、运行 `pnpm lesson doctor` 时，按登记停掉留下的服务、删掉共享内存和信号量、删目录（`leftovers.ts`）。

- 只处理登记过、看护进程已经不在的。进程号可能已经给了别的程序，所以还要比对进程的启动时刻和程序名；Linux 上别的进程号空间（容器）登记的不处理。
- 共享内存段只删「键是这个数据目录的 inode、自己名下、没有进程挂接、创建者已经退出」的；信号量还要核对最后一个信号量上 PostgreSQL 写的标记和创建者进程号。没登记过的段一概不碰，`pnpm lesson doctor` 发现时给出清理命令，由使用者自己决定。
- Docker 容器按标签认：`mll-lesson-kit.owner-host` 是本机、`mll-lesson-kit.owner-pid` 的进程已经不在时删掉。
- 收回按 `TMPDIR` 找登记，换了 `TMPDIR` 就找不到以前的。外部地址上建的 `mll_test_` 库和占用的编号库没有登记，要手动清理（见上）。Windows 上没有 `ps`，看护进程号还在用时不处理。

### PostgreSQL 与 System V 共享内存

每个 PostgreSQL 实例（`initdb` 期间也一样）都要建一个 56 字节的 System V 共享内存段，用来发现同一个数据目录被启动了两次；`shared_memory_type` 选 `mmap` 还是 `sysv` 都躲不开。macOS 上另外还要十几组 System V 信号量。它们归内核管，创建者被 `SIGKILL` 后一直留到重启电脑。macOS 的段全系统只有 32 个（`kern.sysv.shmmni`），占满以后包括使用者自己的 PostgreSQL 在内都起不来；信号量有八万多组，Linux 的段默认 4096 个。

- **沙盒**：macOS 沙盒（AI 编程工具执行命令时常用）允许创建段、不允许后续操作，在里面每运行一次 `initdb` 就留下一个段，沙盒里还删不掉，32 次就占满。所以启动之前先用系统自带的 `perl` 以固定的键试一次（先信号量、后段，建完马上删），不允许就不启动 PostgreSQL，直接说明原因；这样探测多少次最多也只留下一个，下次在沙盒外运行时自动删掉。
- **用完了**：先收回登记过的残留；还是满的、又有程序在用，就排队等，最多等到启动限时；全是残留时马上报错，写明怎么确认、怎么安全地清理。
- **不急着强制结束**：停 `initdb` 和 PostgreSQL 时依次用请求退出的信号，每步都等几秒，最后才 `SIGKILL`，随后核对段确实没有了再删目录。
- 并行查询用的动态共享内存改成放在数据目录里（`dynamic_shared_memory_type=mmap`），随目录一起删；默认的 `posix` 方式在强制结束后会留在系统里，而且没有命令能列出来。

### 命令行：其他语言的判题

```text
node packages/lesson-kit/src/services/cli.ts postgres|redis [--json] [--sources env,local,docker] [--startup-timeout 毫秒]
```

- 起好后标准输出第一行是连接地址（`--json` 时是 `{"url","source","version","detail"}`），来源和版本写在标准错误。
- 之后标准输入每行一个 JSON 请求 `{"id", "op", …}`，标准输出每行一个回复 `{"id", "ok", …}`：postgres 有 `createDatabase`（回复 `name`、`url`）、`dropDatabase`（参数 `name`，只能删本次建的库）；redis 有 `flush`。
- 标准输入关闭、收到 SIGINT / SIGTERM / SIGHUP 时收尾后以退出码 0 结束；服务意外退出时退出码 1；没有可用来源时退出码 3，原因写到标准错误（`--json` 时写在第一行的 `{"error","attempts"}`）。
- 标准输入必须是启动方持有的管道：启动方退出时操作系统关掉它，命令行才知道要收尾。接 `/dev/null` 时会输出地址后立刻收尾。

```python
import subprocess

service = subprocess.Popen(
    ["node", "packages/lesson-kit/src/services/cli.ts", "postgres"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
)
url = service.stdout.readline().strip()
# ……用 url 连接
service.stdin.close()
service.wait()
```

### 断言 SQL

```ts
export function recordQueries(target: Pool | Client): QueryRecorder;
export interface QueryRecorder {
  readonly queries: readonly { text: string; values?: readonly unknown[] }[];
  count(options?: { includeTransactionControl?: boolean }): number; // 默认不算 BEGIN、COMMIT 等事务控制语句
  clear(): void;
  stop(): void; // 恢复原来的 query 方法
}

export function explain(
  db: Pool | Client | PoolClient,
  sql: string,
  values?: readonly unknown[],
  options?: {
    analyze?: boolean; // EXPLAIN ANALYZE，在事务里执行后回滚，不改数据
    settings?: Record<string, string | number | boolean>; // 只对这次生效的参数，如 { enable_seqscan: 'off' }
  },
): Promise<PlanSummary>;
export interface PlanSummary {
  plan: PlanNode; // EXPLAIN (FORMAT JSON) 的根节点
  indexes: string[]; // 用到的索引（Index Scan、Index Only Scan、Bitmap Index Scan）
  seqScans: string[]; // 全表扫描的表
  sorts: PlanNode[]; // 单独的排序节点（Sort、Incremental Sort）
  nodeTypes: string[];
  text: string; // 缩进的计划树，如「Index Scan using messages_session_idx on messages」，写失败说明用
  usesIndex(name: string): boolean;
  hasSeqScan(table?: string): boolean;
  hasSort(): boolean;
}
```

- `recordQueries` 记录连接池的 `query`、`connect()` 借出的连接上的 `query`，Drizzle 这类基于 pg 的库发出的语句也算。开始记录前就借出、还没归还的连接不会被记录。数 N+1 时对比「列表查询」前后的 `count()`。
- `explain` 的 `analyze`、`settings` 在事务里做、做完撤销。传入的连接已经在事务里时（如判题先 `BEGIN`、改了数据再看计划）改用保存点，只撤销 explain 自己做的，不回滚调用方的事务；事务已经出错时直接报错。撤销失败时报原来的错误，坏掉的连接不还回连接池。
- 规划器按统计信息选计划：数据太少时宁可全表扫描。判「用上了索引」之前先造足数据并 `ANALYZE`，或用 `settings: { enable_seqscan: 'off' }` 只判「索引能用上」，两种判法在失败说明里写清楚是哪一种。
