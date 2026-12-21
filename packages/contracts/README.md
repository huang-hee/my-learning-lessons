# Stage 12 公共契约

工作台通过 Rust Edge 访问工作区、会话、运行、审批和实时订阅。工作台、桌面端或外部客户端可以用同一份契约调用 Edge。

| 文件 | 用途 |
| --- | --- |
| [`openapi.yaml`](./openapi.yaml) | 对外 HTTP 路径、权限、状态码、响应头、响应体和 WebSocket 握手 |
| [`src/schemas/`](./src/schemas/) | Draft 2020-12 JSON Schema，描述请求上下文、错误、事件信封和公共幂等记录 |
| [`src/index.ts`](./src/index.ts) | `@mll/contracts` 对应的 TypeScript 静态类型 |
| [实时网关帧 Schema](../../projects/realtime-gateway/spec/schemas/) | WebSocket 的客户端和服务端消息，以及复用的换票响应 |

## HTTP 接口

业务接口在 Edge 配置 BFF 后可用。带 Bearer 凭据调用 HTTP 接口，凭据可为 API Key 或 JWT。普通课程 API Key 具备只读权限。课程启动脚本生成有写权限的演示凭据，JWT 根据其 scopes 校验。WebSocket 握手使用换取的短票。

| 权限 | 端点 | 成功响应 |
| --- | --- | --- |
| `runs:read` | `GET /v1/workspaces` | `200 { workspaces }`，当前身份的工作区，默认名为「运营中心」 |
| `runs:read` | `GET /v1/sessions?workspaceId=…` | `200 { sessions }`，按创建顺序 |
| `runs:write` | `POST /v1/sessions` | 发送 `{ workspaceId, title }`，得到 `201 { session }` |
| `runs:read` | `GET /v1/runs?sessionId=…` 和 `GET /v1/runs/{runId}` | `200 { runs }` 或 `200 { run }` |
| `runs:write` | `POST /v1/runs` | 带 `Idempotency-Key` 发送 `{ sessionId, input }`，新建为 `201 { run }`，重放为 `200 { run }` |
| `runs:read` | `GET /v1/runs/{runId}/events?after=0` | `200 { events }`，一页 JSON 历史 |
| `runs:write` | `POST /v1/runs/{runId}/cancel` | 可发送 `{}`，得到 `200 { run }` |
| `approvals:write` | `POST /v1/runs/{runId}/approvals/{callId}` | 发送 `{"decision":"approve"}` 或 `{"decision":"reject"}`，得到 `200 { run }` |
| `runs:read` | `POST /v1/tickets` | 可发送 `{}`，得到 `201 { ticket, expires_at }` |
| 一次性票据 | `GET /v1/ws?ticket=…` | HTTP `101`，升级后交换 JSON 文本帧 |

`run` 包含 `id`、`sessionId`、`input`、`status`、`createdAt`、`lastSeq`。从历史事件或实时帧取得 `tool.approval_required` 的 `data.call_id`，用作审批路径的 `callId`。读取其他主体的资源与读取不存在的资源都会得到 `404 not_found`。

### 请求 ID 和错误

Edge 从通过鉴权的身份构造公共上下文，包含 `tenantId`、`subjectId`、`scopes` 和 `requestId`。Edge 接收可选的 `X-Request-Id` 和 `traceparent`，下游按路径可获得 `runId` 或 `idempotencyKey`。可用 `GET /v1/runs/preview` 查看上下文。Edge 同时提供 `GET /healthz` 健康检查与 `GET /v1/edge-context` 身份自检。

失败响应形如 `{ error: { code, message, requestId, retryable, details? } }`。记录响应头 `X-Request-Id` 及错误体里的 `error.requestId` 可以关联日志。根据 `code` 与 `details` 判断原因，根据 `retryable` 判断能否重试。策略层返回 `429` 时，`Retry-After` 给出需等待的秒数。任务服务限流映射的 `429` 可能省略这个头。

### 创建运行的幂等

每次创建请求携带一条 `Idempotency-Key`。键长为 1～255 个字符，只能使用空格和 ASCII 可见字符（32–126），且至少包含一个可见字符。

当创建运行的响应丢失时，用原来的 `Idempotency-Key`、`sessionId` 和 `input` 重试。同一租户内，每个主体有独立的键空间。同一主体使用同一个键改动会话或输入会收到 `409 idempotency_conflict`。会话里有另一笔结果待确认的创建时，返回 `409 invalid_request`，`details.reason` 为 `run_creation_pending`。用那一笔原请求的键和内容恢复。

公共的 [幂等记录 Schema](./src/schemas/idempotency.schema.json) 描述以 `(tenantId, idempotencyKey)` 为复合键、以 `requestHash` 判断请求是否相同的模型。G2 工作台的创建请求通过 HTTP 头传键，BFF 按租户、主体和键定位记录，再比较会话和输入。

## 历史与实时订阅

1. 调用历史接口，省略 `after` 时从 0 开始。每页最多返回 200 条事件，只返回 `seq > after` 的记录。把已处理的最后一条 `seq` 用在下一次请求里。空数组表示当前没有更多事件。
2. 用同一交互中的身份向 Edge 换票。浏览器会在换票和握手中携带 `Origin`，两次来源须一致且在允许列表中。无 `Origin` 的客户端在两次请求里都省略该头。根据 `expires_at` 判断票据有效期，握手成功即消耗票据。每次重连重新换票。
3. 握手成功后订阅 `run:<runId>` 或 `session:<sessionId>`，用 `last_seq` 传入对应主题的游标。运行的 WebSocket `seq` 与该运行的 HTTP 历史 `seq` 同源。同一会话的实时通知有自己的序号，按会话主题独立记录。收到运行主题的 `resync_required` 时，可以从已应用的运行序号拉取历史，补齐后用新的 `last_seq` 订阅。

订阅已授权的空会话时传 `last_seq: 0`，BFF 立即发送 `subscribed` 确认。传入非零游标会收到 `invalid_cursor` 错误帧。首个运行建立上游会话映射后，客户端继续通过同一订阅接收 `run.created`，整次订阅只会收到一次 `subscribed`。

例如，已处理 `run_example` 的第 3 条事件时发送以下客户端文本帧，其中主题的运行 ID 来自创建运行的响应。

```json
{ "type": "subscribe", "id": "timeline", "topic": "run:run_example", "last_seq": 3 }
```

HTTP 历史使用 `Stage12EventEnvelope`，投影上游的 `type`、`seq`、`at`、`data`，并保留创建运行的 `requestId`。实时事件帧使用 Realtime Gateway 的 `{ type, id, event, seq, at, data }`。BFF 校验订阅归属，把工作台的会话 ID 映射为实时网关的上游会话 ID。公开短票由签发它的 BFF 进程持有。实时网关自身的 Redis 模式负责网关实例之间的内部票据与会话通知。帧字段见 [实时网关协议](../../projects/realtime-gateway/spec/README.md#4-消息)。

## 多语言消费

- TypeScript 客户端可从 `@mll/contracts` 导入公共类型。用 OpenAPI 中的接口 Schema 对照字段，接收外部 JSON 时另外做运行时校验。
- Rust、Node、Python、Go 和 Java 都从同一份 OpenAPI 3.1 读取 HTTP 定义。按响应状态和媒体类型取 Schema，用支持 Draft 2020-12 的校验器检查实际 JSON。把 `seq`、`lastSeq` 和 `after` 作为整数处理，最大值为 `9007199254740991`。
- 从 `openapi.yaml` 的文件位置解析相对 `$ref`。单独分发规格时，可保留 `packages/contracts/` 与 `projects/realtime-gateway/spec/schemas/` 的相对目录，或先用 OpenAPI 3.1 工具打包引用。单独加载 JSON Schema 时可以按 `$id` 注册本地文件。
- 可用 [工作台联调脚本](../../projects/stage12/check-workbench.mjs) 观察实际 HTTP 响应、票据和订阅帧。
