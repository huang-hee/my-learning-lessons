# @mll/lesson-kit

课程的判题测试和示例共用的工具，三个入口：

| 入口 | 给谁用 | 作用 |
| --- | --- | --- |
| `@mll/lesson-kit/types` | 0.3、R.1、R.2 的判题 | 判类型：在内存里检查学习者的文件和一组类型断言 |
| `@mll/lesson-kit/fake-agent` | 1.9～1.14 的判题 | 进程内的假 Agent 服务，测试脚本逐个放出事件、制造断线和错误 |
| `@mll/lesson-kit/vite-agent` | 1.10、1.11、1.14 的示例页 | Vite 插件：启动 Agent 服务作为后端，转发页面的 `/v1/*` |

要用它的课程，在课程的 `package.json` 的 `devDependencies` 里手动加 `"@mll/lesson-kit": "workspace:*"` 再运行 `pnpm install`（`pnpm new:lesson` 生成的骨架不会自动加），以 `.ts` 源码直接导入。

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

export interface TypeDiagnostic { file: string; line: number; column: number; message: string }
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
export interface AgentBackendApi { backend(): Promise<AgentBackend> | undefined }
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
