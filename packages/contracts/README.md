# Stage 12 公共契约

工作台通过 Rust Edge 访问租户、工作区、Agent 项目、会话、知识库、运行、审批、工单任务、企业集成、桌面核对备注和实时订阅。工作台、桌面端或外部客户端可以用同一份契约调用 Edge。

| 文件 | 用途 |
| --- | --- |
| [`openapi.yaml`](./openapi.yaml) | 对外 HTTP 路径、权限、状态码、响应头、响应体和 WebSocket 握手 |
| [`src/schemas/`](./src/schemas/) | Draft 2020-12 JSON Schema，描述请求上下文、错误、事件信封、公共幂等记录以及工作台业务数据 |
| [`src/index.ts`](./src/index.ts) | `@mll/contracts` 对应的 TypeScript 静态类型 |
| [实时网关帧 Schema](../../projects/realtime-gateway/spec/schemas/) | WebSocket 的客户端和服务端消息，以及复用的换票响应 |

## HTTP 接口

业务接口在 Edge 配置 BFF 后可用。带 Bearer 凭据调用工作台业务接口，凭据可为 API Key 或 JWT。普通课程 API Key 具备只读权限。课程启动脚本生成有写权限的演示凭据，JWT 根据其 scopes 校验。WebSocket 握手使用换取的短票。企业连接器使用专用签名 Webhook。

| 权限 | 端点 | 成功响应 |
| --- | --- | --- |
| `runs:read` | `GET /v1/tenants` | `200 { tenants, defaultTenantId }`，列出可读租户 |
| `runs:read` | `GET /v1/workspaces` | `200 { workspaces }`，所选租户中当前主体的工作区 |
| `runs:write` | `POST /v1/workspaces` | 发送 `{ name }`，得到 `201 { workspace }` |
| `runs:read` | `GET /v1/sessions?workspaceId=…` | `200 { sessions }`，按创建顺序 |
| `runs:write` | `POST /v1/sessions` | 发送 `{ workspaceId, title }`，得到 `201 { session }`。可选的 `Idempotency-Key` 支持同工作区同标题重试，重放得到 `200 { session }`，同键改标题返回 `409` |
| `runs:read` | `GET /v1/runs?sessionId=…` 和 `GET /v1/runs/{runId}` | `200 { runs }` 或 `200 { run }` |
| `runs:write`，知识运行和重放还需 `runs:read` | `POST /v1/runs` | 带 `Idempotency-Key` 发送 `{ sessionId, input, projectId? }` 或 `{ sessionId, knowledge: { answerId, title } }`，新建为 `201 { run }`，重放为 `200 { run }` |
| `runs:read` | `GET /v1/runs/{runId}/events?after=0` | `200 { events }`，一页 JSON 历史 |
| `runs:write`，知识运行还需 `runs:read` | `POST /v1/runs/{runId}/cancel` | 可发送 `{}`，得到 `200 { run }` |
| `approvals:write`，知识运行还需 `runs:read` | `POST /v1/runs/{runId}/approvals/{callId}` | 发送 `{"decision":"approve"}` 或 `{"decision":"reject"}`，得到 `200 { run }` |
| `runs:read` | `POST /v1/tickets` | 可发送 `{}`，得到 `201 { ticket, expires_at }` |
| 一次性票据 | `GET /v1/ws?ticket=…` | HTTP `101`，升级后交换 JSON 文本帧 |

`run` 包含 `id`、`sessionId`、`input`、`status`、`createdAt`、`lastSeq`。绑定 Agent 项目的运行还返回 `agentSnapshot`。从历史事件或实时帧取得 `tool.approval_required` 的 `data.call_id`，用作审批路径的 `callId`。越权资源和不存在的资源都会返回 `404 not_found`。

### 租户和工作区

先调用 `GET /v1/tenants` 获取凭据授予 `runs:read` 的租户。默认租户可读时排在首位，`defaultTenantId` 始终保留凭据的默认租户 ID。每项的 `canWrite` 来源于该租户的 `runs:write` 权限。省略选择头时，该列表接口使用首个可读租户执行策略检查。演示身份可访问晴川商旅（`g2-demo`）和海岬商贸（`g7-demo`），两边均可写入。普通课程 API Key 的租户和权限以凭据原有身份为准。OIDC 的默认租户和权限取自已验证 JWT 的 `tenant_id` 与 `scope`、`scopes`。已签名的 `tenant_memberships` 可包含其他授权项，每项为 `{ tenant_id, name, scopes }`。Edge 使用所选租户对应的权限。

每次 Bearer 业务请求可带单个 `X-Stage12-Tenant`，省略时使用身份的默认租户。选择值为 1～128 个可见 ASCII 字符，逗号和重复的头字段返回 `400 invalid_request`。指定未获授权的租户返回 `403 policy_denied`，`details.policyCode` 为 `tenant_not_allowed`。WebSocket 在换票时确定租户和主体。

每个租户下每个主体有一个默认「运营中心」。用 `POST /v1/workspaces` 新建同租户内的个人工作区。名称去掉首尾空白后为 1～48 个 Unicode 码点，含控制字符（换行、制表符等）、零宽字符、行分隔符或文字方向控制符时返回 `400 invalid_request`。当前租户和主体范围内重名返回 `409 invalid_request`，每人在一个租户内最多有 20 个工作区。创建请求可直接提交名称。响应丢失时，读取所选租户的工作区列表确认是否已创建。会话、运行、企业回执和桌面核对备注继续沿其工作区归属读取。

### 请求 ID 和错误

Edge 从通过鉴权的身份构造公共上下文，包含 `tenantId`、`subjectId`、`scopes` 和 `requestId`。Edge 接收可选的 `X-Request-Id` 和 `traceparent`，下游按路径可获得 `runId` 或 `idempotencyKey`。`tenantId` 为 1～128 个可见 ASCII 字符，不含逗号。`subjectId` 为 1～128 个 Unicode 码点，首尾没有空白，不含控制字符、零宽字符、行分隔符和文字方向控制符。Edge、BFF 和 Schema 使用同一条规则，不合格的编号整份拒绝，不会去掉空白后再接受。可用 `GET /v1/runs/preview` 查看上下文。Edge 同时提供 `GET /healthz` 健康检查与 `GET /v1/edge-context` 身份自检。

失败响应形如 `{ error: { code, message, requestId, retryable, details? } }`。记录响应头 `X-Request-Id` 及错误体里的 `error.requestId` 可以关联日志。根据 `code` 与 `details` 判断原因，根据 `retryable` 判断能否重试。策略层返回 `429` 时，`Retry-After` 给出需等待的秒数。任务服务限流映射的 `429` 可能省略这个头。

可创建的资源都有数量上限。达到上限返回 `409 invalid_request`，`details` 为 `{ reason: "quota_exceeded", resource, limit }`，`message` 写明是哪一项。同一操作还可能因为重名或修订号冲突返回 `409`，靠 `details.reason` 区分。

### 创建运行的幂等

每次创建请求携带一条 `Idempotency-Key`。键长为 1～255 个字符，只能使用空格和 ASCII 可见字符（32–126），且至少包含一个可见字符。

当创建运行的响应丢失时，用原来的 `Idempotency-Key`、`sessionId` 和请求内容重试。同一租户内，每个主体有独立的键空间。同一主体使用同一个键改动会话、输入或项目会收到 `409 idempotency_conflict`。

原键已经丢失时（例如用户刷新了页面），BFF 会在后台用保存的原键重放，恢复后的运行出现在 `GET /v1/runs?sessionId=…`。这期间用新键提交，按结果返回：

| `details.reason` | `retryable` | 含义与处理 |
| --- | --- | --- |
| `run_recovered` | `false` | 上一次提交已经创建成功，`details.runId` 是它的编号。这一次没有受理，先查看那次运行，需要时再提交 |
| `run_creation_pending` | `true` | 上一次的结果仍不能确认，稍后重试 |

上一次提交被明确拒绝时，这一次照常受理。

公共的 [幂等记录 Schema](./src/schemas/idempotency.schema.json) 描述以 `(tenantId, subjectId, idempotencyKey)` 为复合键、以 `requestHash` 判断请求是否相同的模型。同一租户的两个主体使用相同的键，得到两条互不影响的记录。工作台的创建请求通过 HTTP 头传键，BFF 按租户、主体和键定位记录，再比较会话、输入及项目选择。

## Agent 项目与版本

| 权限 | 端点 | 请求及成功响应 |
| --- | --- | --- |
| `runs:read` | `GET /v1/agent-projects?workspaceId=…` | `200 { projects, canWrite }`，每项带草稿和生效版本 `active`，从未发布时为 `null` |
| `runs:read` | `GET /v1/agent-projects?workspaceId=…&projectId=…` | `200 { project }`，带全部版本和最近 100 条发布记录 |
| `runs:write` | `POST /v1/agent-projects` | 发送 `{ workspaceId, name, instructions, tools }`，得到 `201 { project }` |
| `runs:write` | `POST /v1/agent-projects/{projectId}/draft` | 发送 `{ revision, instructions, tools }`，得到 `200 { project }` |
| `runs:write` | `POST /v1/agent-projects/{projectId}/publish` | 发送 `{ revision }`，得到 `200 { project }` |
| `runs:write` | `POST /v1/agent-projects/{projectId}/rollback` | 发送 `{ revision, version }`，得到 `200 { project }` |

- 项目按租户、主体和工作区归属访问。项目 ID 为 UUID。在同一工作区创建同名项目时返回 `409 invalid_request`。名称与指令去掉首尾空白后分别为 1～48 和 1～2000 个 Unicode 码点。工具数组可以为空，可用工具为 `calculator`、`save_note`、`slow_task`，每种工具最多出现一次。
- `revision` 从 1 开始。保存草稿、发布或回退使用当前 `revision`，成功后加一。版本号从 1 开始，每次发布生成不可变的版本。回退只移动 `activeVersion` 并追加 `rollback` 记录，保留草稿和历史版本。版本与发布记录按时间从旧到新返回。
- 项目已被其他请求更新时返回 `409 invalid_request`，`details.reason` 为 `revision_conflict`，`details.revision` 为当前值。草稿与生效版本相同、回退目标已生效时同样返回 `409`，原因是 `already_active`。回退目标不存在时返回 `404`。项目写入由工作区内重名约束和 `revision` 控制，响应丢失时可重新读取工作区的项目列表确认结果。
- 普通运行可以提交 `projectId` 选择会话所在工作区的项目。项目必须先发布，未发布返回 `409 invalid_request`。BFF 在受理事务中保存激活版本的快照，包含项目 ID、名称、版本号、指令及工具。客户端只提交项目 ID。对同一幂等键的恢复继续使用原快照，发布和回退以后受理的运行使用当时的激活版本。读取历史或正在进行的运行仍可取得其原快照。通用运行、知识计划和工单运行沿用原入口。
- BFF 调用 Node Agent Core 时传内部字段 `agent_snapshot`。Core 以快照指令构建系统提示，并限制模型可选和实际可执行的工具。快照中的 `save_note` 仍需要人工审批。

运行时可使用 [租户与工作区 Schema](./src/schemas/workspace.schema.json) 和 [Agent 项目 Schema](./src/schemas/agent-project.schema.json)，单独加载时同时注册其相对引用。

## 知识库与运行计划

| 权限 | 端点 | 请求及成功响应 |
| --- | --- | --- |
| `runs:read` | `GET /v1/knowledge/documents?workspaceId=…` | `200 { documents, canWrite }`。`canWrite` 表示当前身份是否具备 `runs:write` |
| `runs:write` | `POST /v1/knowledge/documents` | 提交 `{ workspaceId, title, text }`，得到 `201 { document }` |
| `runs:read` | `GET /v1/knowledge/documents/{sourceId}?workspaceId=…&version=…` | `200 { sourceId, title, version, text }`，读取指定版本的完整原文 |
| `runs:write` | `POST /v1/knowledge/documents/{sourceId}/rollback` | 提交 `{ workspaceId, version }`，得到 `200 { document }`，将该版本设为当前版本 |
| `runs:read` | `POST /v1/knowledge/search` | 提交 `{ workspaceId, question }`，得到 `200 { answerId, question, status, answer, citations }` |
| `runs:read` | `POST /v1/knowledge/plans` | 提交 `{ workspaceId, answerId, title }`，得到 `200 { plan }`，预览期间没有工具副作用 |

文档归属于当前身份的工作区。同标题的新原文生成新版本。提交当前版本相同的原文可安全重试，仍返回 `201`。标题和问题分别去掉首尾空白后最多 80 和 300 个 Unicode 码点。JSON 请求体最多 64 KiB，其中非空白的原文按 UTF-8 计最多 32000 字节。服务保留原文空白和换行，按纯文本或 Markdown 存储。回滚保留全部历史版本。读取、回滚或预览时，未知资源和越权资源均返回 `404 not_found`。未配置知识服务时，知识接口返回 `503 upstream_unavailable`。

工作区的文档版本目录达到 8 MiB 响应容量上限时，再导入会使目录超限的新版本返回 `422 invalid_request`，`details.field` 为 `workspaceId`。已有版本及当前版本保持原样。

检索使用工作区内的当前版本。`status: "answered"` 带 `answerId` 和至少一条引用，`status: "refused"` 的 `answerId` 为 `null`，`citations` 为空。每条引用包含 `sourceId`、`title`、`version`、`chunkId`、`start`、`end` 和 `quote`。按 `sourceId` 和 `version` 读回原文后，使用 `Array.from(text).slice(start, end).join('')` 得到 `quote`。例如含 `🧳` 的原文中，该字符占一个码点，直接对 JavaScript 字符串使用 `.slice(start, end)` 会按 UTF-16 单元切分。

计划中的 `tool` 为 `save_note`。服务端根据 `answerId` 对应的回答快照生成 `arguments.content` 和 `citations`，客户端可编辑 `arguments.title`。回滚后，已保存的回答仍引用检索时的版本。用 `POST /v1/runs` 提交 `knowledge: { answerId, title }` 时，BFF 根据会话所属的工作区重新生成计划。审批通过后才写笔记。创建和查询返回的 `run.input` 是可读问题，`run.knowledgePlan` 保留生成的计划。历史和实时订阅沿用原事件格式。

[知识 Schema](./src/schemas/knowledge.schema.json) 的 `$defs` 可独立用于验证，例如 `knowledge.schema.json#/$defs/SearchResult`。应用层另行验证 UTF-8 字节数、资源归属、版本和引用切片。

## 工单任务

工单任务按租户、主体和工作区隔离。全部任务接口需要 `runs:read`，并按操作检查额外权限。读取越权任务和不存在的任务均返回 `404 not_found`。

| 端点 | 额外权限 | 请求及成功响应 |
| --- | --- | --- |
| `GET /v1/tasks?workspaceId=…` | | `200 { tasks, canWrite, canApprove }`，摘要按创建时间从新到旧排列 |
| `POST /v1/tasks` | `runs:write` | 带 `Idempotency-Key` 发送 `{ workspaceId, title, description, scenario }`，新建为 `201 { task }`，同键重放为 `200 { task }` |
| `GET /v1/tasks/{runId}` | | `200 { task }`，明细含执行和尝试 |
| `POST /v1/tasks/{runId}/decision` | `approvals:write` | 发送 `{ "decision": "approve" }` 或 `{ "decision": "reject" }`，得到 `200 { task }` |
| `POST /v1/tasks/{runId}/cancel` | `runs:write` | 发送 `{}` 或省略请求体，得到 `200 { task }` |
| `POST /v1/tasks/{runId}/retry` | `runs:write` | 带 `Idempotency-Key` 发送 `{ executionId }`，得到 `200 { task }` |
| `GET /v1/tasks/{runId}/events?after=0` | | `200 { events }`，按 `seq` 升序排列 |

`scenario` 可取 `normal`（正常）、`timeout_once`（首次超时）、`always_fail`（自动尝试持续失败）、`slow`（慢任务）。标题和说明会先去掉首尾空白，再分别检查 1～80 和 1～500 个 Unicode 码点。下例创建一个等待人工审批的工单计划。

```json
{
  "workspaceId": "workspace_demo",
  "title": "上海住宿超标复核",
  "description": "每晚 680 元，超过上限 30 元，请补充说明。",
  "scenario": "normal"
}
```

- `runId` 是 Agent Core 的运行 ID。任务发起后进入 `planning`，等待决策时是 `waiting_approval`。批准后由 BFF 把已授权的计划交给 Go。等待 Go 接单时，状态为 `planning`，`message` 显示等待原因。工单写入完成后状态为 `succeeded`，`ticketId` 有值。
- `jobId` 在 Go 接单后取得。每次执行有独立的 `executionId`，内部尝试以 `attempt` 从 1 开始计数。自动重试沿用 `executionId`，死信后的手动重试新增一个 `executionId` 并保留旧记录。
- 任务可在规划、等待审批、排队、运行和等待自动重试时取消。手动重试需要任务处于 `dead_letter`，且提交当前的 `executionId`。响应丢失时，用同一个键和参数重试。状态或执行号冲突是 `409 invalid_request`，同键异参是 `409 idempotency_conflict`。
- `traceId` 是固定的 32 位小写十六进制 ID。BFF 从有效的 `traceparent` 提取，或在没有有效值时生成，写入任务和事件。任务的 `requestId` 记录首次创建请求，HTTP 响应头 `X-Request-Id` 关联本次调用。
- 事件从 `seq: 1` 开始，包含计划、审批和执行阶段。将最后处理的 `seq` 作为下一次的 `after`，可获得 `seq > after` 的所有已记录事件。空数组表示当前没有更新。

任务接口的 JSON 示例见 [OpenAPI](./openapi.yaml)，运行时校验可使用 [任务 Schema](./src/schemas/task.schema.json) 的 `CreateRequest`、`TaskResponse`、`ListResponse` 和 `EventsResponse` 等定义。任务的归属、状态转换、排序和连续序号由服务端保证。

## 企业连接器与审批回执

业务接口均需要 `runs:read`，写接口还需要 `runs:write` 和合法的 `Idempotency-Key`。回执归属于当前租户、主体和工作区。读取不存在的资源和越权资源均返回 `404 not_found`。企业集成接口的请求体上限为 16 KiB。

| 端点 | 请求及成功响应 |
| --- | --- |
| `GET /v1/enterprise?workspaceId=…` | `200 { connector, receipts, canWrite, canReplay }`，未连接时 `connector` 为 `null`，回执按创建时间从新到旧 |
| `POST /v1/enterprise/connect` | 发送 `{ workspaceId }`，得到 `200 { connector }`。已连接时返回原连接 |
| `POST /v1/enterprise/receipts` | 发送 `{ workspaceId, runId, decision, scenario }`，新建为 `201 { receipt }`，同键同参重试为 `200 { receipt }` |
| `POST /v1/enterprise/receipts/{eventId}/replay` | 还需要 `approvals:write`。发送 `{ workspaceId, deliveryId }`，得到 `200 { receipt }` |
| `POST /v1/webhooks/enterprise` | 连接器签名投递审批事件，得到 `200 { duplicate }` |

- 连接「华东审批中心」后，连接器在 Java 服务内使用模拟企业授权。工作台可传 `runId: null` 使用示例工单 `WO-1001`，或指定本工作区已成功并拥有 `ticketId` 的任务。BFF 根据任务记录填入工单 ID 和标题。同一个真实工单只能创建一个企业回执。
- 回执的 `decision` 为企业系统的 `APPROVED` 或 `REJECTED`，`localStatus` 为工作台的 `pending`、`approved` 或 `rejected`。投递状态为 `pending`、`retry_wait`、`delivered` 或 `dead_letter`。轮次从 1 开始，每轮内的尝试也从 1 开始。断线等未收到 HTTP 响应的尝试记为 `httpStatus: 0`。
- `scenario` 可取 `normal`、`fail_once` 或 `always_fail`。后两种分别模拟首轮首次接收失败和首轮持续接收失败。模拟失败返回 `503 upstream_unavailable`，中文消息为「工作台暂时无法接收回执」。首轮持续失败在三次尝试后进入死信。用当前死信的 `deliveryId` 重放时沿用 `eventId` 并生成新的 `deliveryId`，旧轮次及其尝试保留。
- 用原幂等键和参数恢复写请求。已用键的参数发生变化时返回 `409 idempotency_conflict`。未连接、工单尚未写成、工单已有回执、重放过期轮次或当前轮次未进入死信时返回 `409 invalid_request`。
- `traceId` 关联同一回执的整条链路。每轮的 `requestId` 关联触发该轮的业务请求，每条审计的 `requestId` 关联该次传入的 Webhook。轮次、尝试、审计各自按时间从旧到新排序。

连接器发送 `Content-Type: application/json`。将无前导零的十进制 Unix 秒写入 `X-Webhook-Timestamp`，以 UTF-8 文本密钥对「时间戳文本 + 一个 ASCII 点号 + 原始请求体字节」计算 HMAC-SHA256，再将 64 位十六进制摘要以 `sha256=` 为前缀写入 `X-Webhook-Signature`。Edge 通过策略边车校验原始字节、签名和 300 秒时间窗口，分配本次入站请求号并转发。每次投递生成新 `nonce`，使自动重试和重放使用新签名。

重复发送原签名得到 `409 invalid_request`，签名无效或超过时间窗口得到 `401 unauthorized`。事件已成功消费时，重新签名并发送相同业务事件会得到 `200 { "duplicate": true }`。首次成功消费会原子写入本地结果、消费记录与审计，并返回 `200 { "duplicate": false }`。相同 `eventId` 的业务字段发生变化时返回 `409 invalid_request`。

[企业 Schema](./src/schemas/enterprise.schema.json) 提供业务表单、回执和 Webhook 的字段约束。单独加载时一并注册 [任务 Schema](./src/schemas/task.schema.json)，其中定义了共用的安全标识、UTC 时间和追踪 ID。

## 桌面核对备注

| 端点 | 权限 | 请求及成功响应 |
| --- | --- | --- |
| `GET /v1/desktop/notes?workspaceId=…&eventId=…` | `runs:read` | `200 Stage12DesktopNote`，首次读取的版本为 `0`，正文和审计为空 |
| `POST /v1/desktop/notes` | `runs:read`、`runs:write` | 带 `Idempotency-Key` 发送 `{ workspaceId, eventId, deviceId, baseVersion, text }`，得到 `200 Stage12DesktopNote` |

备注绑定当前身份工作区内已成功消费的企业回执。待消费、越权或未知的资源统一返回 `404 not_found`。企业审批和原审计继续从 `GET /v1/enterprise` 读取。备注的独立审计记录版本、设备标签、请求 ID 和 UTC 时间，响应带截至该版本的最新 20 条，按版本升序排列。

保存时按原文校验 1～500 个 Unicode 码点，须包含至少一个非空白字符。`baseVersion` 与当前版本一致才保存，成功后版本加一。同一主体在同一工作区用原键和原参数重试会返回原保存版本。同键异参得到 `409 idempotency_conflict`。使用新键提交过期的 `baseVersion` 得到 `409 invalid_request`，客户端重新读取后由用户处理版本冲突。

[备注 Schema](./src/schemas/desktop.schema.json) 提供 `SaveRequest`、`Note` 和 `Audit` 定义。单独加载时一并注册 [任务 Schema](./src/schemas/task.schema.json)。

## 历史与实时订阅

1. 调用历史接口，省略 `after` 时从 0 开始。每页最多返回 200 条事件，只返回 `seq > after` 的记录。把已处理的最后一条 `seq` 用在下一次请求里。空数组表示当前没有更多事件。
2. 用同一交互中的身份和租户向 Edge 换票。浏览器会在换票和握手中携带 `Origin`，两次来源须一致且在允许列表中。无 `Origin` 的客户端在两次请求里都省略该头。根据 `expires_at` 判断票据有效期，握手成功即消耗票据。每次重连重新换票。
3. 握手成功后订阅 `run:<runId>` 或 `session:<sessionId>`，用 `last_seq` 传入对应主题的游标。运行的 WebSocket `seq` 与该运行的 HTTP 历史 `seq` 同源。同一会话的实时通知有自己的序号，按会话主题独立记录。收到运行主题的 `resync_required` 时，可以从已应用的运行序号拉取历史，补齐后用新的 `last_seq` 订阅。

令牌过期后，BFF 用关闭码 `4401` 断开已建立的连接。凭据没有过期时间时，连接最长保留 15 分钟，到时同样以 `4401` 断开。收到后重新换票。换票返回 `401` 说明凭据已失效，停止重连并更换凭据。每个用户最多 32 条连接，超出时换票或握手返回可重试的 `429`。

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
- 在仓库根目录运行 `pnpm --filter @mll/contracts test`，检查公开 OpenAPI 示例，以及请求和响应的字段约束。
- 可用 [工作台联调脚本](../../projects/stage12/check-workbench.mjs) 观察实际 HTTP 响应、票据和订阅帧。
