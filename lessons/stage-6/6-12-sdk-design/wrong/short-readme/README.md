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
