# @mll/workbench-sdk

Agent 工作台知识库的 TypeScript SDK。需要 Node.js 24.15 或更高的版本，只支持 ESM。

## 快速开始

```ts
import { createKnowledgeClient, SdkError } from '@mll/workbench-sdk';

const client = createKnowledgeClient({
  origin: process.env.KB_ORIGIN ?? 'http://127.0.0.1:4120',
  token: () => process.env.KB_TOKEN ?? '',
});

try {
  const result = await client.ask({ kbId: 'travel', question: '过夜能报多少？' });
  if (result.status === 'refused') {
    console.log('没有答案，转人工：', result.reason);
  } else {
    console.log(result.answer);
    for (const citation of result.citations) {
      const source = await client.document(citation);
      console.log(`出处：${source.title} 第 ${source.version} 版`);
    }
  }
} catch (error) {
  if (!(error instanceof SdkError)) throw error;
  console.error(error.code, error.status, error.requestId);
}
```

令牌不要写进代码，也不要在浏览器里使用这个 SDK：令牌会被看到。

## 方法

| 方法                                           | 作用                               | 会自动重试吗             |
| ---------------------------------------------- | ---------------------------------- | ------------------------ |
| `ask({ kbId, question }, options?)`            | 提问，返回 `answered` 或 `refused` | 不会，重复提问会重复计费 |
| `document({ kbId, docId, version }, options?)` | 读指定版本的原文                   | 会                       |
| `documents(kbId, options?)`                    | 逐条列出文档，用 `for await`       | 会，每页分别计算         |

`options` 里可以传 `signal`（取消）和 `timeoutMs`（这一次的时限）。`refused` 的 `reason` 以后会增加，请准备一个默认的处理方式。

对服务端的要求：`ask()` 和 `document()` 用的是 `/v1` 一开始就有的接口。`documents()` 用的目录接口 `GET /v1/knowledge-bases/{kbId}/documents` 是后来加的，服务端没有时抛出 `http`，`status` 是 404。

## 错误

失败时抛出 `SdkError`，按 `code` 判断，不要按 `message` 判断：

| `code`             | 意思                   | 怎么办                                    |
| ------------------ | ---------------------- | ----------------------------------------- |
| `invalid_input`    | 参数不合法，没有发请求 | 改代码                                    |
| `network`          | 连不上，或者中途断开   | 看 `cause`；提问可能已经被处理            |
| `timeout`          | 超过了时限             | 调大 `timeoutMs`，或者稍后再试            |
| `cancelled`        | 你取消了               | 不用处理                                  |
| `http`             | 服务端回了错误状态     | 看 `status`、`serverCode`、`retryAfterMs` |
| `invalid_response` | 内容不符合约定         | 带着 `requestId` 联系服务方               |

有一个例外：`token` 传函数时，函数抛出的错误原样交给你，不包成 `SdkError`，也不通知 `onRequest`。函数运行时，`timeoutMs` 和 `signal` 停不下它，请在函数里自己设时限。

报障时请提供 `requestId`。
