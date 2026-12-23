# 模拟模型

从仓库根目录运行 `pnpm mock-llm`，端口默认为 4010。服务提供兼容 Chat Completions 的 `/v1/chat/completions`，根据最新用户消息的 `[[scenario:名称]]` 标记生成可重复的输出。模拟的是 OpenAI 的 Chat Completions，其他家的接口（包括 OpenAI 自己的 Responses）格式和规则都不同。

## 拒绝哪些请求

真实接口会拒绝的请求，这里同样返回 HTTP 400，不替调用方兜底。错误对象和真实接口同形，`param` 指出出错的字段：

```json
{
  "error": {
    "message": "第 2 条消息（assistant）发起的工具调用缺少结果：call_mock_1_0。它们的 tool 消息必须紧跟在这条消息后面，现在紧接着的是第 3 条消息（user）",
    "type": "invalid_request_error",
    "param": "messages.[1].role",
    "code": null
  }
}
```

`message` 是模拟服务自己的措辞，不是 OpenAI 的原文，判题和示例不要拿它当真实报错展示，也不要断言它的文字。除了空的 `tool_calls`，下表的 `code` 都是 null，真实接口给什么值未确认。`param` 里的下标从 0 开始，文字里的「第几条」从 1 开始。

| 会被拒绝的请求 | 依据 |
| --- | --- |
| `assistant` 消息发起的工具调用缺少结果，或结果和它之间夹了别的消息 | 用户贴出的真实报错（400，`param` 形如 `messages.[4].role`，`code` 为 null）。接口参考没有写这条规则 |
| `tool` 消息没有 `tool_call_id` | 接口参考列为必填 |
| `tool` 消息前面没有对应的调用、编号对不上、同一个调用回答两次 | 未确认，按会被拒绝模拟 |
| `assistant` 消息没有 `content`，也没有 `tool_calls`、`refusal` | 接口参考：没有 `tool_calls` 时 `content` 必填 |
| `tool_calls` 是空数组 | 用户贴出的真实报错（400，`param` 形如 `messages[1].tool_calls`，`code` 为 `empty_array`） |
| `tool_calls` 里缺 `id`、`type`、`function.arguments`，或编号重复 | 字段必填见接口参考；编号重复未确认，按会被拒绝模拟 |
| `tools` 或历史里的工具名不是 1～64 个字母、数字、下划线、连字符 | 接口参考写明字符集和长度；历史里的名字不合规也会报 400，见用户贴出的真实报错 |
| 历史里的工具名在这次请求的 `tools` 里没有定义 | 未确认，按会被拒绝模拟。模型自己编出来的名字例外，见下 |
| `max_completion_tokens`、`max_tokens` 不是大于 0 的整数，或两个一起传 | 类型见接口参考；取值下限和两个一起传未确认，按会被拒绝模拟 |

依据的出处：[Chat Completions 接口参考](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[错误码](https://developers.openai.com/api/docs/guides/error-codes)（写明 `type`、`param`、`code` 的含义，后两个可以为 null）、[缺少工具结果的真实报错](https://github.com/openai/codex/issues/7275)、[tool_calls 为空的真实报错](https://community.openai.com/t/1112016)、[工具名不合规的真实报错](https://community.openai.com/t/gpt-4-0125-preview-hallucinating-tool-calls/609610)。

模型会编出不存在的工具名（`unknown-tool` 场景）。调用方原样带回这个调用，再附上「没有这个工具」的结果，是正常的处理方式，所以场景自己发出的名字不要求在 `tools` 里。`missing-tool-name` 场景连名字都没给，调用方只能带着空名字回传，也只有这个场景收下空名字；OpenAI 的接口不接受空名字。

没有模拟的检查：`tools` 是空数组（第三方资料称真实接口会报「too short」，这里当作没有工具；没有工具时不要带这个字段）、`model` 必填、`role` 的取值、`tool_choice` 指定的工具是否存在、`response_format` 里 Schema 本身是否合规、JSON 模式要求消息里出现「JSON」字样。这里能通过，不代表真实接口会接受。

故意发非法请求来演示或判题时，加上请求头 `X-Mock-Expect: rejected` 声明期望被拒绝。请求不合规时照常返回 400；请求没有问题时返回 500（`code` 为 `expected_rejection`），免得写错了例子还当作演示成功。

## 工具和输出长度

- 请求没有 `tools`（或 `tool_choice` 为 `none`）时不返回工具调用，场景里该调用工具的那一步改成回复「这次请求没有可用的工具，我只能直接回复。」。要检查调用方会不会拦住模型擅自发起的调用，用 `call-tool` 并写 `"ignoresMissingTools":true`。`raw-stream` 原样发送给定的分片，不受影响。
- `max_completion_tokens` 和已弃用的 `max_tokens` 都生效，超出时截断，`finish_reason` 为 `length`。模拟服务把一个字符算作一个 token，工具名和参数也计入，和 `usage.completion_tokens` 是同一种算法；真实模型的 token 数不能这样估算。
- 截断落在工具调用里时，`arguments` 只剩半截；放不下工具名的调用不出现。真实接口在这种情形下的分片细节未确认。

## 拒绝和结构化输出

`refusal` 场景模拟模型拒绝回答：说明放在 `message.refusal`（流式时是 `delta.refusal`），`content` 为 null，`finish_reason` 是 `stop`。`refusal` 和 `finish_reason` 与 [OpenAI 发布结构化输出时的示例](https://openai.com/index/introducing-structured-outputs-in-the-api/)一致；示例里没有写 `content`，它为 null 和流式时第一片的写法未确认。

`structured-output` 场景输出参数里给的 JSON：

```text
[[scenario:structured-output]] {"value":{"category":"access"}}
[[scenario:structured-output]] {"value":{"category":"password"},"flaw":"schema"}
[[scenario:structured-output]] {"value":{"category":"access"},"flaw":"truncated"}
```

| 参数 | 含义 |
| --- | --- |
| `value` | 模型的输出，写成紧凑的 JSON；是字符串时原样输出，用来给出不是 JSON 的回复 |
| `flaw` | 不写时输出完整的 `value`；`schema` 表示它不符合请求要求的格式；`truncated` 只输出前一半，`finish_reason` 为 `length` |
| `ignoresStrict` | 为 true 时，请求带了 `strict: true` 也照样给出不符合的输出，模拟收下这个参数却不保证结果的兼容服务 |

请求带了 `response_format` 时会核对 `value`：没写 `flaw: "schema"` 却不符合、写了却符合，都返回 400 并说明原因。`strict: true` 时 OpenAI 保证正常结束的输出符合 Schema，所以要另写 `ignoresStrict` 才能给出不符合的内容。核对支持 `type`、`enum`、`const`、`properties`、`required`、`additionalProperties`、`items`、`anyOf`、文档内的 `$ref`，以及长度、个数、数值范围和 `pattern`，其余关键字忽略。

## 可传参的场景

这几个场景的参数是一段 JSON，接在标记后面直到消息末尾。参数不合法时返回 HTTP 400。

| 场景 | 参数 | 行为 |
| --- | --- | --- |
| `call-tool` | `{"name","arguments","ignoresMissingTools"?}`，或由它们组成的数组 | 第 1 步原样发出这些工具调用，第 2 步回复「完成」。`arguments` 是字符串时当作参数原文，用来给出不合法的 JSON。`ignoresMissingTools` 为 true 时没有 `tools` 也照样返回调用 |
| `long-text` | `{"chunks","size"}` | 不停顿地输出 `chunks` 片、每片 `size` 个字符 |
| `raw-stream` | `{"frames","contentType"?,"eol"?,"sliceBytes"?}` | 第 1 步把 `frames` 的每一项作为一个 SSE 事件发出，不补 `[DONE]`；第 2 步回复「完成」。`sliceBytes` 把整个响应切成这么大的小块逐块写出 |
| `text-then-tools` | `{"text":[{"chunks","size"}…],"calls":[{"name","arguments"}…]}` | 第 1 步不停顿地输出几段文字，再发出这些工具调用；第 2 步回复「完成」。先攒下很多事件，再停在等待确认 |
| `structured-output` | `{"value","flaw"?,"ignoresStrict"?}` | 见「拒绝和结构化输出」 |

```text
[[scenario:call-tool]] {"name":"calculator","arguments":{"expression":"1 + 2"}}
```

## 测试用的查询接口

| 接口 | 返回 |
| --- | --- |
| `GET /_mock/active?contains=<文字>` | `{ "active": 数量 }`：最后一条用户消息包含这段文字、还没结束的请求数 |
| `GET /_mock/requests?contains=<文字>` | `{ "requests", "authorizations" }`：最近收到的请求体，以及一一对应的 `Authorization` 请求头（没带时为 null） |

## 知识笔记

`knowledge-note` 是第 12 阶段工作台的内部场景。BFF 在确认会话与工作区归属后向知识服务取得计划，将它作为 `[[scenario:knowledge-note]] ` 后的无填充 Base64URL UTF-8 JSON 传给 Agent Core。计划包含 `answerId`、`question`、`tool: "save_note"`、`arguments: { title, content }` 和该回答的 `citations`。每条引用带文档 ID、标题、版本、片段 ID、字符区间和原文。

知识服务核对引用对应的原文与版本。模拟模型读取计划中的标题和带来源正文，发出一次 `save_note` 工具调用。Agent Core 请求人工审批，同意后写入笔记。模型按本轮工具结果回复保存状态。计划格式错误时，模型返回 HTTP 400。

## 工单计划

`task-ticket` 是任务中心的内部场景。BFF 将 `{ title, description, scenario }` 编码为无填充 Base64URL UTF-8 JSON，接在 `[[scenario:task-ticket]] ` 后。模型使用原计划调用一次 `request_ticket`。收到 `{ approved: true }` 时回复工单申请已获准提交，工单进度在任务中心查询。
