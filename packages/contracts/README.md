# Stage 12 公共契约

| 文件 | 用途 |
| --- | --- |
| [`openapi.yaml`](./openapi.yaml) | Edge 对外 HTTP 路径、鉴权、状态码、响应头与响应体 |
| [`src/schemas/`](./src/schemas/) | JSON Schema，供各语言实现校验交换的 JSON |
| [`src/index.ts`](./src/index.ts) | TypeScript 侧的静态类型 |

OpenAPI 直接引用响应体的 JSON Schema。Rust、Node、Python、Go 和 Java 的契约测试可以使用同一份规格。复制规格时保留目录结构，使相对引用仍然有效。

## 请求上下文与错误

Edge 鉴权后从可信身份构造上下文。必填字段为 `tenantId`、`subjectId`、`scopes` 和 `requestId`。权限用字符串数组表示。追踪头存在时可以透传为 `traceparent`，下游还可以按场景携带 `runId` 或 `idempotencyKey`。对外字段名为小驼峰。

失败响应形如 `{ error: { code, message, requestId, retryable, details? } }`。`requestId` 和响应的 `X-Request-Id` 对应。`retryable` 表明相同请求在约定条件下可否重试，收到 `Retry-After` 时先等待相应秒数。重试有副作用的操作时遵守幂等约定。

## 幂等与事件

- 幂等请求必填 `tenantId`、`idempotencyKey` 和 `requestHash`。`(tenantId, idempotencyKey)` 是记录的复合键。命中后比较 `requestHash`，相同则复用原结果，不同则返回 `409 idempotency_conflict`。单列存储可用可逆编码，避免两段值带分隔符时产生相同键。
- 事件的 `version` 固定为 `1`，`eventType` 标明事件种类，`eventId` 标识单条事件。`seq` 在同一 `runId` 内从 1 递增，使用 JavaScript 可精确表示的正安全整数。`requestId` 关联触发请求，`tenantId` 关联租户，`occurredAt` 记录发生时间，`data` 承载业务数据。事件生产者负责分配连续序号。

Agent Core 和 Realtime Gateway 继续使用各自的协议。Stage 12 的适配层负责对接公共字段。
