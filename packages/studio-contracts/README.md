# @mll/studio-contracts

第 13 阶段「智能体工作台」的契约：工作流定义、执行计划、运行事件、执行器协议、插件、规则、智能体定义。各服务、各节课都照这里的写，已经有的字段、枚举值、错误码只加不改。

| 目录              | 内容                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemas/`        | JSON Schema（2020-12）。`node-types/core.json` 是九种内置节点类型的目录条目，`tools/builtin.json` 是内置工具的                                                                               |
| `src/`            | TypeScript 的类型和函数：严格解析、规范化和哈希、类型描述、各种校验、日志核对、节点路径。不依赖 Node 的模块，浏览器里也能用                                                                  |
| `bindings/`       | 别的语言的类型。`testdata/` 是每种绑定都要读得进、原样写得回的事件和协议消息                                                                                                                 |
| `fixtures/`       | 样例。`workflow/`、`plan/` 是三份内置流程，`events/` 是完整的运行日志，`kernel/` 是调度内核的（写法见 [`fixtures/kernel/README.md`](fixtures/kernel/README.md)），`conditions/` 是条件求值的 |
| `openapi/`        | 内部服务之间的接口。谁改接口，谁同时改两端和这里；不受「只加不改」的限制                                                                                                                     |
| `scripts/sync.ts` | 把 `bindings/` 和 `fixtures/` 同步进用到它们的模块                                                                                                                                           |

```bash
pnpm --filter @mll/studio-contracts test
pnpm --filter @mll/studio-contracts run sync            # 写入
pnpm --filter @mll/studio-contracts run sync --check    # 只核对，不一致时退出码是 1
cd packages/studio-contracts/bindings/go && go test ./...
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

`strictParse()` 判出重复的键、落单的代理项、不是整数或超出 2^53−1 的数字、`-0`。文本本身读不成 JSON、有重复的键或落单的代理项时错误码是 `invalid_json`，没有值；只有数字不合规时是 `schema_violation`，值照给，后面的校验能接着做。

`hashOf()` 对规范化的字节算 SHA-256。规范化只有这一份实现，别的语言把哈希当作不透明的键。定义的哈希不算 `layout`，计划的 `hash` 对没有 `hash` 的计划算。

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
- **条件的层数。** 最外面是第 1 层，`all`、`any`、`not` 里的条件各深一层，最多 8 层。
- **容器的 `refs`。** 计划里容器节点的 `refs` 除了自己 `inputs`、`params` 引用的节点，也包括 `body` 里引用的外层节点；`body` 里的节点只列同一层的。
- **模板里的占位。** 从 `{{` 到它后面最近的 `}}` 是一处占位，去掉两端的空格后要是一条引用路径，否则整条绑定不合规，报 `schema_violation`。单独的 `}}` 和单个花括号是普通文字，没有转义。`params` 里的绑定和条件要看节点类型目录才找得到，`validateWorkflow()`、`validatePlan()` 不查它们。
- **`error` 出口。** 从调度内核的第 3 级起。`node.failed` 的 `will_retry`、`retry_at`、`port` 三样由内核的 `RetryDecision` 给出，外壳原样写进事件，不看节点的 `policy`。
- **沿用的节点。** 局部运行里沿用旧结果的节点只写一条带 `pinned` 的 `node.completed`：节点列在 `run.started` 的 `derived_from.pinned` 里，没有 `node.scheduled`，`attempt` 恒为 1。
- **插件的存储。** `kv_put` 的 `value` 是字符串，存进去什么，读出来就是什么；结构化的内容由插件自己先序列化。
- **插件读到的响应。** 状态码是 0 时有一份响应：`fetch` 是 `{ "status", "body" }`，`kv_get` 是 `{ "found": true, "value" }` 或 `{ "found": false }`，`kv_put` 是 `{}`。状态码不是 0 时没有响应，`read` 返回 0。插件要忽略响应里不认识的字段。
- **锁定的版本。** `locked[].version` 对插件是 `"1.2.0"` 这样的字符串，其余是整数。
- **路径里的下标。** 引用路径和节点路径里的下标不写前导零。

`checkLog()` 核对一条完整的日志，三样不查，由内核样例管：

- 同一批事件里的先后；
- 一轮的 `status` 和里面有没有节点失败是否相符；
- `item_count` 和实际的轮数是否相等。
