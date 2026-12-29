# @mll/studio-contracts

第 13 阶段「智能体工作台」的契约：工作流定义、执行计划、运行事件、执行器协议、插件、规则、智能体定义。各服务、各节课都照这里的写，已经有的字段、枚举值、错误码只加不改。

| 目录              | 内容 |
| ----------------- | ---- |
| `schemas/`        | JSON Schema（2020-12）。`node-types/core.json` 是九种内置节点类型的目录条目，`tools/builtin.json` 是内置工具的 |
| `src/`            | TypeScript 的类型和函数：严格解析、规范化和哈希、类型描述、各种校验、日志核对、节点路径。不依赖 Node 的模块，浏览器里也能用 |
| `bindings/`       | Go、Python、Rust、Java 的类型，用法见「别的语言」。`testdata/` 是每种绑定都要读得进、原样写得回的事件和协议消息 |
| `fixtures/`       | 样例，见「样例」 |
| `openapi/`        | 内部服务之间的接口，一个服务一份。`engine`、`api` 已经定稿；`capability-host`、`agent-runtime`、`registry`、`mcp-hub` 是草稿，由第一个实现它的流程定稿。谁改接口，谁同时改两端和这里；不受「只加不改」的限制，`/compile` 除外 |
| `scripts/sync.ts` | 把 `bindings/` 和 `fixtures/` 同步进用到它们的模块 |

```bash
pnpm --filter @mll/studio-contracts test
pnpm --filter @mll/studio-contracts run sync            # 写入
pnpm --filter @mll/studio-contracts run sync --check    # 只核对，不一致时退出码是 1
cd packages/studio-contracts/bindings/go && go test ./...
cd packages/studio-contracts/bindings/python && uv run pytest
cd packages/studio-contracts/bindings/rust && cargo test
cd packages/studio-contracts/bindings/java && mvn test
```

## 用法

资产正文（定义、计划、规则、智能体定义）先过 `strictParse()`，再用对应的 `validate…()` 核对，两边的问题合在一起报：

```ts
import { strictParse, validateWorkflow } from '@mll/studio-contracts';

const parsed = strictParse(text);
const issues = [
  ...(parsed.ok ? [] : parsed.issues),
  ...('value' in parsed ? validateWorkflow(parsed.value) : []),
];
```

`strictParse()` 判出重复的键、落单的代理项、不是整数或超出 2^53−1 的数字、`-0`，对象和数组最多套 64 层（最外层是第 1 层）。文本本身读不成 JSON、有重复的键或落单的代理项、嵌套超过 64 层时错误码是 `invalid_json`，没有值；只有数字不合规时是 `schema_violation`，值照给，后面的校验能接着做。

`validate…()` 只给出位置和说明（`{ pointer, message }`），不给诊断码，由调用的一方按自己所在的阶段填：保存和编译的结构阶段填 `schema_violation`，编译器查到 `params` 里的条件、绑定和类型描述时填 `param_invalid`。后一类归编译器查：哪些参数是条件、哪些是绑定，要看节点类型目录的 `structured`，`validateWorkflow()`、`validatePlan()` 手里没有目录，不查 `params` 里面的内容。查的时候用 `validateCondition()`、`validateBindings()`，给出的位置接在参数后面。

事件、协议消息、插件调用里的自由值（`input`、`output`、`payload` 这些内容不由契约规定的位置）可以有小数，不能有超出双精度范围的数，如 `1e400`：`JSON.parse` 会把它读成无穷大，校验函数报出它的位置。`validateValue()` 拿值对照类型描述时也这样查；声明为 `integer` 的位置，绝对值不能超过 2^53−1。

`hashOf()` 对规范化的字节算 SHA-256。规范化只有这一份实现，别的语言把哈希当作不透明的键。定义的哈希不算 `layout`，计划的 `hash` 对没有 `hash` 的计划算。

## 样例

| 目录 | 内容 |
| --- | --- |
| `workflow/`、`plan/` | 定义，和它编译出来的计划。`名字.catalog.json` 是编译请求里的目录：三份内置流程（`hello-claim`、`expense-precheck`、`batch-check`）的带着全部内置条目，其余的只有用到的 |
| `manifest/`、`rule/`、`agent/` | 插件清单、规则、智能体定义 |
| `events/` | 一行一个事件的 `.jsonl` 是一次运行的完整日志，`.json` 是单独一个事件 |
| `executor/` | 执行器协议的消息：`{ "type": 消息的名字, "value": 内容 }` |
| `strict/` | 资产正文的原文里才看得出来的问题。`text` 是一份插件清单的原文，`expect` 写收还是拒、由谁判出、错误码和位置 |
| `canonical/` | 规范化：`input` 是输入，`base64` 是规范化之后的字节，`hash` 是它的哈希。只有本包的测试读，别的语言没有规范化的代码 |
| `kernel/` | 调度内核，写法见 [`fixtures/kernel/README.md`](fixtures/kernel/README.md) |
| `conditions/` | 条件求值 |
| `projection/` | 事件帧和画布应有的状态 |

`valid/` 谁都得收，`invalid/` 谁都得拒，`tolerate/` 只多了不认识的字段或事件类型：Schema 拒，读入方必须收。`invalid/` 里每个样例配一份 `名字.expect.json`，写法有三种：

- 定义的是 `{ "stage", "diagnostics" }`。`stage` 是 `structure` 的，本包就判得出；`graph`、`reference` 的结构合规，要编译器配着 `名字.catalog.json` 才判得出。`diagnostics` 是完整的诊断，只有诊断码和位置是约定，`message`、`hint` 的文字不是。
- 整条日志的（`.jsonl`）是 `{ "log": [{ "rule", "seq" }] }`：每个事件单独都合规，`checkLog()` 判出这几处，`rule` 的名字见「日志级的检查」。
- 其余的是 `{ "code", "pointers" }`：出问题的位置，协议消息的相对于 `value`。

重复的键、落单的代理项、写成 `null` 的可选字段，各语言的 JSON 库默认的反应不同，所以只放在 `strict/` 里，不放进 `invalid/`。

### 诊断指到哪里

| 诊断码 | `pointer` |
| --- | --- |
| `schema_violation` | 不合规的那个字段 |
| `duplicate_node_id` | 后出现的那个节点的 `/id` |
| `unknown_edge_endpoint` | 这条边的 `/from` 或 `/to` |
| `duplicate_edge`、`self_edge` | 这条边，重复的指后出现的 |
| `cycle` | 环上在 `nodes` 里排在最前的节点，`related` 是环上的全部节点 |
| `unknown_node_type` | 节点的 `/type`；类型有、版本没有时是 `/typeVersion` |
| `unknown_port` | 边的 `/port` |
| `missing_body`、`unexpected_body` | 节点；节点的 `/body` |
| `error_port_without_edge` | 节点的 `/policy/onError` |
| `policy_ignored` | 不适用的那个字段，如 `/policy/timeoutMs` |
| `shadowed_node` | 里面那个节点的 `/id` |
| `param_invalid` | 出问题的那个参数；条件、绑定里面的问题接着往里指 |
| `unknown_input` | 那个输入 |
| `missing_required_input` | 节点的 `/inputs` |
| `unknown_tool` | `/params/tool` |
| `unknown_asset`、`subflow_cycle` | `/params/agent` 或 `/params/workflow` |
| `ref_…` | 那条绑定 |
| `type_mismatch` | 那条绑定，或那个条件 |
| `bad_default` | 绑定的 `/default` |

缺了必填的东西，指到该有它的那个对象。`node` 是节点路径，容器里的写成 `容器id/节点id`，不带下标。

### 日志级的检查

`checkLog()` 核对一条完整的日志，返回 `{ rule, seq, message }` 的列表，空的就是合规。`rule` 是违反了哪一条：

| `rule` | 查什么 |
| --- | --- |
| `seq` | 序号从 1 起，一个接一个 |
| `run_started` | 第一条是 `run.started`，而且只有这一条 |
| `time` | `at` 不倒退 |
| `run_id` | 每条事件的 `run_id` 都和第一条的相同 |
| `run_kind` | 工作流运行里没有 `message.*`、`tool.*`、`context.assembled`、`guard.decided`、`skill.loaded`，智能体运行里没有 `node.*`、`timer.*`、`iteration.*`、`human.*` |
| `parent` | 第一条 `run.started` 的 `parent` 和 `ancestry` 要么都有，要么都没有（空数组算没有）。上级是哪一种运行看 `ancestry` 的最后一项：是工作流运行，`parent` 带 `node`；是智能体运行，不带 |
| `run_terminal` | 恰好一个终态事件，在最后 |
| `node_order` | 节点事件的先后和 `attempt`，沿用旧结果的节点写得对不对，事件和定时器所在的节点是不是在途 |
| `node_started_without_kind` | `node.started` 只出现在带 `kind` 的节点上 |
| `lease` | 同一次尝试里，租约过期了才能重领；没有被领走的节点没有 `node.lease_expired`；过期的 `generation` 是领走时的那个；一个节点的 `generation` 一次比一次大，跨尝试也不回头 |
| `retry_time` | `retry_at` 不早于 `node.failed` 的 `at` |
| `human` | 一个节点只请求一次决定；决定在请求给出的选项里，只有一次 |
| `iteration` | 轮的开始和结束，轮里的节点夹在两者之间 |
| `timer` | 定时器先设后了结，恰好一次 |
| `unfinished` | 终态时没有在途的节点、没了结的定时器、没结束的轮 |
| `run_outcome` | 不在任何一轮里的节点失败了、又没有走 `error` 出口，终态就不是 `run.completed` |

四样不查，由内核样例管：

- 同一批事件里的先后；
- 一轮的 `status` 和里面有没有节点失败是否相符；
- `item_count` 和实际的轮数是否相等；
- 轮的下标是不是从 0 起、一个接一个。

智能体运行里消息和工具事件的先后照 Agent Core 规格，由它的契约测试管，这里也不查。

### 画布的状态

`projection/` 的格式是同目录的 `fixture.schema.json`：`frames` 是收到的事件帧，`view` 是读完之后的状态。几处要留心的：

- 被跳过的节点没有执行过：此前没有 `node.scheduled` 的，`attempt` 是 0。
- 只有 `node.scheduled` 会去掉上一次尝试留下的 `error`、`retryAt`。等着重试的节点被取消，这两样还在。
- 让节点变成 `running` 的不只有 `node.started`：`purpose` 是 `wait` 的 `timer.set`、`iteration.started`（改的是容器节点）、`node.child_started` 也是。
- `node.lease_expired`、`timer.fired`、`timer.cancelled`、`iteration.completed`、`human.resolved` 等不在状态表里的事件，和不认识的类型一样不改状态，只把 `run.lastSeq` 往前推。
- 容器的进度：`core/foreach` 在带 `item_count` 的 `node.scheduled` 时建立；`core/loop` 在第一个 `iteration.started` 时建立，没有总数。

## 别的语言

| 语言 | 文件 | 引用的办法 | 读和写 |
| --- | --- | --- | --- |
| Go | `bindings/go/contract.go` | 同步进模块 | `DecodeAsset`、`DecodeMessage`、`Encode` |
| Python | `bindings/python/studio_contracts/` | 路径依赖 | `Workflow.model_validate_json()`，规则用 `RULE.validate_json()`；写出用 `to_json()` |
| Rust | `bindings/rust/contract.rs` | 同步进包，依赖 `serde`（带 `derive`）和 `serde_json`（带 `float_roundtrip`） | `read()`、`write()` |
| Java | `bindings/java/src/main/java/com/mll/studio/contracts/` | 同步进项目，依赖 `jackson-databind` | `Contracts.readAsset()`、`Contracts.readMessage()`、`Contracts.write()` |

四种绑定的约定相同：资产正文遇到不认识的字段报错，事件和协议消息忽略；读的时候连同字段的约束一起查；没有值的可选字段不写出来，`null` 不收；时间固定写三位毫秒。自由值里超出双精度范围的数读入时拒绝；写出时遇到 JSON 写不了的数（`NaN`、无穷大）报错，不换成别的值；Rust 例外，见下。直接用各语言的 JSON 库读写这些类型，得不到这几条。

Rust 有两处要用的一方自己留心：

- `serde_json` 默认的读法会让小数差最末一位（`0.11004983596837925` 变成 `0.11004983596837924`），用到绑定的包要在自己的 `Cargo.toml` 里开 `float_roundtrip`，绑定替不了它。
- 无穷大和非数放进 `serde_json::Value` 时就变成了 `null`，`write()` 拦不住。往自由值里放算出来的浮点数时，用 `serde_json::Number::from_f64()`，得到 `None` 就报错。

各语言都有的是资产、事件和执行器协议的类型。编译接口、诊断和插件调用只有 Rust 有：用到它们的能力宿主是 Rust 写的。Rust 里工作流定义叫 `Definition`，类型描述叫 `TypeDesc`；Java 的类型分在 `Assets`、`Events`、`Executor` 三个类里。

执行器协议的错误码在 Schema 里是枚举，读入方不按枚举拒：不认识的 409 当作放弃这个任务。

资产正文的原文由工作台 API 用 `strictParse()` 查过，绑定读到的是规范化之后的内容，所以下面几种原文绑定不一定拦得住：

| 原文 | Go | Python | Rust | Java |
| --- | --- | --- | --- | --- |
| 重复的键 | 收后一个 | 收后一个 | 字段重复时拒，`properties`、`params` 这类名字自己起的收后一个 | 拒 |
| 落单的代理项 | 换成 U+FFFD | 拒 | 拒 | 收 |
| `-0` | 拒 | 读成 0 | 拒 | 读成 0 |

Java 的安装校验直接读插件包里的 `plugin.json`，没有经过工作台 API，收下的这两种要自己查，还要查嵌套不超过 64 层。

事件和协议消息不过 `strictParse()`，下面三种原文各边的反应也不同。整数写成 `1.0`、年份写成 `0000` 是写出方不许的，自由值套多深没有规定；读入方收和拒都算合规，所以不放进 `valid/`、`invalid/`：

| 原文 | TypeScript | Go | Python | Rust | Java |
| --- | --- | --- | --- | --- | --- |
| 整条消息的嵌套层数 | 读不限；`validateRunEvent()` 在 `data` 套几千层时报嵌套太深 | 最多 10000 | 最多 200 | 最多 127 | 最多 1000 |
| 整数字段写成 `1.0`、`1e0` | 收，按值看 | 拒 | 拒 | 拒 | 拒 |
| 年份 `0000` | 收 | 收 | 拒 | 收 | 收 |

消息里不认识的字段会被忽略，里面有超出双精度范围的数（如 `1e400`）时又不同：Rust、Java 整条拒绝；Go、Python 不看它的值，消息照收，只有事件的 `data` 例外，它里面的数连同不认识的字段一起查，也拒绝。写出方不要写这样的数。

单独读一个条件或绑定时，绑定不查引用的来源：流程和守卫规则用的是同一个类型，`args.*` 和 `inputs.*` 都读得进来。来源由读它的编译器和简易编译照所在的位置查，不对就报 `param_invalid`。

## 插件调用 ABI

一次调用起一个 WASI 模块实例（`wasi_snapshot_preview1`），不传参数、环境变量和目录。JSON 的结构见 `schemas/plugin-abi.schema.json`。

| 通道 | 内容 |
| --- | --- |
| 标准输入 | `Invocation`：`{ "tool": 工具名, "input": 对象, "context": { "call_id", "idempotency_key" } }` |
| 标准输出 | `Result`：`{ "ok": true, "output": 对象 }` 或 `{ "ok": false, "error": { "code", "message" } }`。只能有这一个 JSON，不超过 1 MiB |
| 标准错误 | 调试日志，宿主按调用保存，不进结果，只留前 16 KiB |
| 退出码 | 0 是正常结束，`ok` 是 `false` 时也写 0。非 0 是插件自己崩了，宿主把退出码原样记进错误说明，126 以上的也一样 |
| 宿主函数 | 模块 `mll_host` 的 `call` 和 `read`。插件要导出名叫 `memory` 的线性内存 |

### 宿主函数

`call(ptr: u32, len: u32) -> u32` 把 `[ptr, ptr + len)` 里的一段 JSON 请求交给宿主，返回状态码：

| 请求 | 响应 |
| --- | --- |
| `{ "op": "fetch", "url", "method"?, "headers"?, "body"?, "secret"?: { "name", "header" } }` | `{ "status", "body" }`。4xx、5xx 也算请求做成了；`body` 按 UTF-8 解，不合规的字节换成 U+FFFD |
| `{ "op": "kv_get", "key" }` | `{ "found": true, "value" }` 或 `{ "found": false }` |
| `{ "op": "kv_put", "key", "value" }` | `{}` |

| 状态码 | 含义 |
| --- | --- |
| 0 | 成功，有一份响应 |
| 13 | 没有这项权限 |
| 22 | 请求不合规，或 `[ptr, ptr + len)` 不全在插件的内存里（这时宿主什么都不读） |
| 28 | 超出配额，键和值太长也算 |
| 110 | 宿主替插件做的事没能在这次调用剩余的时间里做完 |

`read(ptr: u32, cap: u32) -> u32` 把上一次请求的响应复制到 `ptr` 起的位置，返回响应的总字节数：

- 返回值大于 `cap`：缓冲区不够，什么都没写。照返回值重新准备缓冲区再读，响应保留到下一次 `call`。
- 缓冲区够大，但从 `ptr` 起放不下（越出了插件的内存）：插件当场陷入，这次调用按 `plugin_crashed` 算。
- 状态码不是 0 时没有响应，返回 0。

`key`、`value`、`body` 都是字符串。`value` 存进去什么，读出来就是什么；结构化的内容由插件自己先序列化。插件要忽略响应里不认识的字段。

### 限制

| 限制 | 清单里的字段 | 超出时 | 重试 |
| --- | --- | --- | --- |
| 指令预算（燃料） | `limits.fuel` | `plugin_out_of_fuel` | 不重试 |
| 墙钟期限。空转、睡眠、停在宿主函数里都要按时返回 | `limits.timeoutMs` | `plugin_timeout` | 可重试 |
| 线性内存 | `limits.memoryMb` | 增长的请求被拒绝，`memory.grow` 得到 -1。插件自己处理了、正常结束的照常算成功；之后陷入或以非 0 退出的是 `plugin_memory_exceeded` | 不重试 |
| 标准输出 | 固定 1 MiB，正好 1 MiB 不算超 | `plugin_output_too_large` | 不重试 |
| 标准错误 | 固定 16 KiB | 多出来的丢掉，插件那一侧的写操作会报错，不影响结果 | |
| 调用栈 | 固定 512 KiB | 陷入，是 `plugin_crashed` | 不重试 |

`limits` 三个字段的默认值就是上限，清单只能往小里收。几种情形撞在一起时，取下面第一个对得上的：

1. 到了墙钟期限：`plugin_timeout`。
2. 燃料耗尽：`plugin_out_of_fuel`。之前被拒绝过内存也归这里。
3. 标准输出超过上限：`plugin_output_too_large`。写不进去之后以非 0 退出的仍归这里。
4. 被拒绝过内存，并且陷入或以非 0 退出；或者模块声明的初始内存就超过上限：`plugin_memory_exceeded`。
5. 陷入，或者以非 0 退出：`plugin_crashed`。
6. 正常结束，但标准输出不是恰好一个合规的 JSON：`plugin_bad_output`。

后两种也不重试。燃料数不是确切的计量：同一份输入每次消耗的可能不同，`limits.fuel` 只当上限用，不要断言具体的数。

## 同步到别的模块

Go、Rust、Java 的模块要自成一体，需要的类型文件和样例复制进去。用到的一方在自己的目录（`projects/studio/` 或 `lessons/stage-13/` 之下）放一个 `studio-sync.json`：

```json
{
  "copy": {
    "contract/contract.go": "bindings/go/contract.go",
    "tests/fixtures/kernel/L1": "fixtures/kernel/L1",
    "tests/fixtures/plan": "fixtures/plan"
  },
  "same": [{ "dir": "starter", "as": "../13-8-pure-scheduler/solution", "except": ["branch.go"] }]
}
```

- `copy`：放到哪里（相对这个文件）→ 契约包里的文件或目录。代码文件的第一行写明来源，不要直接改；JSON 写不了注释，原样复制。目录里多出来的文件只报错，不删。
- `same`：两个目录逐文件相同，`except` 里的除外。下一级的起始代码和上一级的参考答案靠它核对，只核对，不写入。

内核样例的 `plan` 有的是 `fixtures/` 下的路径，同步 `kernel/` 时把 `plan/` 一起带上。

## 约定的细节

- **重试的等待。** 没写的字段按默认值算之后，`maxBackoffMs` 不能小于 `backoffMs`。所以 `backoffMs` 大于 60000 时要连 `maxBackoffMs` 一起写。
- **条件的层数。** 最外面是第 1 层，`all`、`any`、`not` 里的条件各深一层，最多 8 层。流程里的条件超过了由编译器报 `param_invalid`，守卫规则的 `when` 由 `validateRule()` 查。
- **容器的 `refs`。** 计划里容器节点的 `refs` 除了自己 `inputs`、`params` 引用的节点，也包括 `body` 里引用的外层节点；`body` 里的节点只列同一层的。
- **模板里的占位。** 从 `{{` 到它后面最近的 `}}` 是一处占位，去掉两端的空格后要是一条引用路径，否则整条绑定不合规，报 `schema_violation`。单独的 `}}` 和单个花括号是普通文字，没有转义。`params` 里的由编译器在参数阶段查，报 `param_invalid`；简易编译也要查。
- **`error` 出口。** 从调度内核的第 3 级起。`node.failed` 的 `will_retry`、`retry_at`、`port` 三样由内核的 `RetryDecision` 给出，外壳原样写进事件，不看节点的 `policy`。
- **沿用的节点。** 局部运行里沿用旧结果的节点只写一条带 `pinned` 的 `node.completed`：节点列在 `run.started` 的 `derived_from.pinned` 里，没有 `node.scheduled`，`attempt` 恒为 1。
- **事件的大小。** 单个事件的 `data` 序列化后不超过 32 KiB，`validateRunEvent()` 查，套得太深、写不成 JSON 的也在这里报；各语言的绑定不查，写事件的一方自己把关。`human.resolved` 的 `payload` 没有 `payload_ref` 的写法，和别的字段一起受这个限制；引擎的接口在超过时回 413（`payload_too_large`）。
- **插件带来的规则和 Skill。** `contributes.rules`、`contributes.skills` 带来的名字，在工作区里不能已经有：同类同名（规则还要同一个范围）的资产已经在，或者别的装着的插件带了同名的，安装被拒绝。
- **锁定的版本。** `locked[].version` 对插件是 `"1.2.0"` 这样的字符串，其余是整数。
- **包内的路径。** 清单里的 `wasm`、`skills`、`rules` 是一段或几段，用单个 `/` 隔开，不以 `/` 开头或结尾；每段不是空的，不是 `.` 也不是 `..`，里面没有 `\`、`:`、控制字符（U+0000～U+001F、U+007F）和 U+2028、U+2029。归档里的条目名照同一条规则，由解包的一方查，目录条目末尾的 `/` 除外。
- **上级运行。** `run.started` 的 `parent` 在上级是工作流运行时一定带 `node`，由写事件的一方把关，Schema 不查，`checkLog()` 查；上级是智能体运行时只有 `run_id`。
- **候选没有版本号。** 发布时评测跑的候选还不是版本，智能体运行的 `run.started` 里 `agent` 只有 `name` 和 `hash`；别的智能体运行都写 `version`。
- **智能体的步数。** `limits.maxSteps` 最大是 8，不写也是 8，和 Agent Core 规格单个任务的上限相同。
- **路径里的下标。** 引用路径和节点路径里的下标不写前导零。
