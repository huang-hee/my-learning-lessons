# Workbench Knowledge SDK

这个教学包提供 [4.20 知识库 HTTP 接口](https://huang-hee.github.io/my-learning-lessons/stage-4/4-20-knowledge-base-agent/) 的两个读取操作。使用 Node.js 24.15 或更高版本和 ESM。

```ts
import { createKnowledgeClient, SdkError } from '@mll/workbench-sdk';

const client = createKnowledgeClient({
  origin: 'http://127.0.0.1:4120',
  token: 'demo-travel-reader',
});
const controller = new AbortController();

try {
  const result = await client.ask({ kbId: 'travel', question: '过夜能报多少？' }, controller.signal);
  if (result.status === 'answered') {
    const citation = result.citations[0];
    if (!citation) throw new Error('缺少出处。');
    const source = await client.document(citation, controller.signal);
    console.log(source.version, source.markdown);
  } else {
    console.log(result.reason);
  }
} catch (error) {
  if (!(error instanceof SdkError)) throw error;
  console.log(error.code, error.status, error.serverCode);
}
```

- `origin` 指服务地址的协议、主机和端口。调用方在 Node 进程中提供身份，示例使用 4.20 的只读教学身份。
- `ask` 只接收知识库和问题。4.20 检索当前制度。命中时每条引用携带知识库、文档 ID、版本和原文位置，拒答时返回原因。
- `document` 接收 `{ kbId, docId, version }`。版本范围为 1 到 `Number.MAX_SAFE_INTEGER`，可直接传入 `ask` 返回的引用。SDK 核对返回的文档 ID 和版本。偏移按 Unicode 码点计算。
- 两个方法都接受可选的 `AbortSignal`，覆盖请求和正文读取。取消只终止客户端等待与读取，服务端仍可能完成已开始的工作。
- `SdkError.code` 可为 `invalid_input`、`http`、`network`、`invalid_response` 或 `cancelled`。HTTP 错误另带 `status`，响应含字符串 `error` 时另带 `serverCode`。有效的业务拒答走正常返回值。
- npm 包版本遵循语义化版本，当前包调用 HTTP `/v1`。制度版本独立变化。仓库课程 6.12 的 `examples/external.mjs` 会编译、打包并在临时项目实际安装。
