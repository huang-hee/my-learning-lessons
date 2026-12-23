# Stage 12 Node BFF

从仓库根目录运行整套工作台。

```bash
node projects/stage12/dev.mjs
```

从仓库根目录运行实际服务链路的集成验证。脚本使用临时数据库和本地模拟模型。

```bash
node projects/stage12/check-workbench.mjs
```

## 单独启动

Agent Core 与 Realtime Gateway 需要先启动，并配置同一个内部服务 API Key。在启动 BFF 前，通过本地环境注入 `UPSTREAM_API_KEY` 和 `BFF_INTERNAL_TOKEN`。Rust Edge 的 `BFF_INTERNAL_TOKEN` 必须与 BFF 的值一致。

```bash
node projects/stage12/bff/src/main.ts
```

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | BFF 监听地址 |
| `PORT` | `4072` | BFF 监听端口 |
| `DB_PATH` | `data/stage12-bff.db` | SQLite 文件位置，相对启动目录 |
| `BFF_INTERNAL_TOKEN` | 必填 | 校验来自 Rust Edge 的请求 |
| `AGENT_URL` | `http://127.0.0.1:4020` | Agent Core HTTP 和 SSE |
| `REALTIME_URL` | `http://127.0.0.1:4030` | Realtime Gateway HTTP 和 WebSocket |
| `UPSTREAM_API_KEY` | 必填 | BFF 调用 Agent Core 和 Realtime Gateway 的服务凭据 |
| `ALLOWED_ORIGINS` | `http://localhost:5178,http://127.0.0.1:5178` | 允许的浏览器来源，逗号分隔 |
| `KNOWLEDGE_URL` | 未配置 | Python 知识服务的本机 HTTP 根地址 |
| `KNOWLEDGE_INTERNAL_TOKEN` | 未配置 | BFF 调用 Python 知识服务的内部凭据 |
| `ENTERPRISE_URL` | 未配置 | Java 企业连接服务的本机 HTTP 根地址 |
| `ENTERPRISE_INTERNAL_TOKEN` | 未配置 | BFF 调用 Java 企业连接服务的内部凭据 |

部署时由一个 BFF 进程负责该 SQLite 文件和短票。工作台通过 Rust Edge 访问 HTTP 和 WebSocket。BFF 的 `/healthz` 用于本机就绪探针。

## 数据与权限

每个租户内的每个主体都有一个默认工作区。BFF 用 Edge 提供的租户和主体查工作区、会话和运行。路由还会检查操作权限。读取及换票要求 `runs:read`，创建和取消要求 `runs:write`，审批要求 `approvals:write`。WebSocket 握手消耗短票，订阅时再次检查资源归属。

会话建立时先保存本地记录。若创建请求带 `Idempotency-Key`，会话与键在同一事务中保存。同一工作区用原键和原标题重试，返回已创建的会话。同键改标题会冲突，不带键的调用每次都会新建会话。首次创建运行经 Realtime Gateway 进入 Agent Core，返回后把上游会话 ID 与本地会话绑定。之后同一会话创建运行复用这个上游会话。BFF 保存运行元数据，Agent Core 执行运行、处理审批决定并生成事件序号。

创建运行时通过 `Idempotency-Key` 标识当前提交。在同一租户和主体下，使用同一会话、输入和键重试，会返回已有运行的当前状态。上游请求超时后，继续使用原键和原输入来确认本次是否已创建。BFF 会把首次提交参数和上游会话映射保存到 SQLite，供进程重启后恢复。

客户端刷新页面后可能已经没有原键。BFF 每 2 秒检查一次结果待确认的创建，用保存的原键重放，失败后退避，间隔最长 60 秒。找回的运行出现在会话的运行列表里，并照常通知会话订阅者。期间用新键提交时先确认上一笔：已创建则返回 `409`，`details` 为 `{ reason: "run_recovered", runId }`；上游明确拒绝过则受理这一次；仍不能确认则返回可重试的 `409`，`details.reason` 为 `run_creation_pending`。

### 实时连接的有效期

Edge 把 JWT 的 `exp` 放在上下文的 `credentialExpiresAt`。票据和用它建立的 WebSocket 都不会活过这个时间，到时 BFF 以 `4401` 关闭连接，之后换票返回 `401`。凭据没有过期时间时，连接最长保留 15 分钟，重新换票会再次经过 Edge 的鉴权。每个用户最多 32 条连接和 64 张未使用的票据，每个租户最多 256 条和 2048 张，超出返回可重试的 `429 rate_limited`。

### 数量上限

| 资源 | 上限 |
| --- | --- |
| 一个用户在一个租户内的工作区 | 20 |
| 一个工作区的会话 | 500 |
| 一个会话的运行 | 100 |
| 一个工作区的 Agent 项目 | 50 |
| 一个项目的版本 | 100 |
| 一个用户未完成的工单任务 | 32 |
| 一个工作区的工单任务 | 500 |

达到上限返回 `409 invalid_request`，`details` 为 `{ reason: "quota_exceeded", resource, limit }`。工单执行队列另有按工作区、用户和租户的限额，见 [Go 执行器](../task-runner/README.md#配额与公平性)。

`GET /v1/runs/:runId/events?after=0` 每次返回最多 200 条事件，按上游 `seq` 排序。取下一页时，把最后一条事件的 `seq` 放入 `after`。回读过的事件保存到 SQLite，方便下次补读。

## 个人工作区与 Agent 项目

工作台右上角的「切换空间」先向 [Rust Edge](../../edge-gateway/rust/README.md) 请求 `GET /v1/tenants`。前端按租户分别携带 `X-Stage12-Tenant` 读取 `GET /v1/workspaces`。默认租户不可读时，前端显式指定目录里第一个可读租户。BFF 只使用 Edge 校验后的租户与主体，两个账号即使选中同名工作区，也读不到对方的数据。

在当前租户中提交 `POST /v1/workspaces` 和 `{ "name": "差旅复核" }` 创建个人工作区。名称去掉首尾空白后不能含控制字符（换行、制表符等）、零宽字符和文字方向控制符，否则返回 `400 invalid_request`，因此用零宽连字符拼成的组合表情也不能用。同一租户、同一账号下重名返回 `409`。初次打开旧库时，BFF 在事务中替换原有的工作区唯一约束，保留工作区编号和名称，再校验外键。会话和已有运行仍指向原工作区。升级前应停止 BFF 并备份 SQLite 文件。升级后的库不能直接交给旧版 BFF：旧版依赖已被替换的唯一约束，新用户建默认工作区时会报错。要退回旧版，先恢复升级前的备份，升级后写入的数据不在其中。

| 入口 | 请求参数 | 结果 |
| --- | --- | --- |
| `GET /v1/agent-projects` | 查询参数 `workspaceId` | 该区项目的草稿、生效版本与写权限 |
| `GET /v1/agent-projects` | 查询参数 `workspaceId`、`projectId` | 一个项目的草稿、全部版本和最近 100 条发布记录 |
| `POST /v1/agent-projects` | `workspaceId`、`name`、`instructions`、`tools` | 创建未发布项目 |
| `POST /v1/agent-projects/:id/draft` | `revision`、`instructions`、`tools` | 替换草稿，保留已发布版本 |
| `POST /v1/agent-projects/:id/publish` | `revision` | 冻结草稿并启用新版本 |
| `POST /v1/agent-projects/:id/rollback` | `revision`、`version` | 启用该项目已有的版本，保留草稿 |

每次成功修改项目都会推进修订号 `revision`。例如两页都读到修订号 3，一页保存后修订号变成 4，另一页再用 3 发布就会得到 `409`。此时需要重新读取，核对差异再决定是否提交。版本号只在发布时递增。回退 v1 后再次发布，已有的 v2 仍可查阅。

普通会话创建运行时可附带 `projectId`。BFF 根据会话和项目核对工作区，在记录请求的同一事务中保存当时生效的版本、指令和可用工具。浏览器不能指定快照。重试必须使用原项目、输入和幂等键。历史与进行中的运行从各自的 `agentSnapshot` 读取设置，未绑定项目的旧记录省略此字段。

部署时先升级 [Node Agent Core](../../agent-core/node/README.md)，再升级 BFF、Edge 和客户端。绑定项目的内部请求把输入与快照一起放在 `project_run` 中。只识别顶层 `input` 的旧 Core 会在执行前拒绝它。BFF 会保留原请求，待服务恢复后可使用原键重试。未绑定项目的运行仍使用顶层输入。

## 知识服务

同时设置 `KNOWLEDGE_URL` 和 `KNOWLEDGE_INTERNAL_TOKEN` 即可启用。未设置时，知识路由和新知识运行返回 `503 upstream_unavailable`，已落库的运行可继续回放，普通运行可照常创建。完整工作台启动脚本负责启动 Python 和配置凭据。

| 入口 | 权限 |
| --- | --- |
| `GET /v1/knowledge/documents`、`GET /v1/knowledge/documents/:sourceId` | `runs:read` |
| `POST /v1/knowledge/search`、`POST /v1/knowledge/plans` | `runs:read` |
| `POST /v1/knowledge/documents`、`POST /v1/knowledge/documents/:sourceId/rollback` | `runs:write` |

BFF 校验 Edge 请求上下文、权限与工作区归属，再向 Python 发送原可信上下文与知识服务内部凭据。请求体上限为 64 KiB，内部响应上限为 8 MiB。文档原文按原 UTF-8 字符保存，引用用 Unicode 码点计下标。知识服务在写入时检查完整目录能否在响应上限内返回。目录达到容量时，导入返回 `422 invalid_request`，事务会回滚。

知识运行通过相同的 `POST /v1/runs` 创建，提交 `{ "sessionId": "...", "knowledge": { "answerId": "...", "title": "..." } }` 和 `Idempotency-Key`，须同时有 `runs:read` 和 `runs:write`。BFF 从会话定位工作区，用回答编号和标题向 Python 申请计划，然后交由原审批流程执行。计划超过 Agent Core 的 8000 字符输入上限时返回 `400 invalid_request`，同一幂等键可用于修正后的提交。首次提交保存原计划和上游请求参数，超时重试及成功重放都复用这份计划。运行响应里的 `input` 和会话实时通知显示问题，`knowledgePlan` 保留完整计划和版本引用。

知识运行的取消与审批也要求 `runs:read`，以及各自原有的操作权限。审批请求只提交 `decision`，工具参数由创建时的计划确定。

## 工单任务

同时配置 `TASK_URL` 和 `TASK_INTERNAL_TOKEN` 启用 Go 工单执行。工作台脚本会启动 Go 服务并配置凭据。单独启动时，`TASK_URL` 指向本机 Go HTTP 根地址，`TASK_INTERNAL_TOKEN` 与 Go 服务的值一致。未配齐时，新建、审批、取消与重新执行返回 `503 upstream_unavailable`，已保存的任务与事件仍可读取。

| 入口 | 在 `runs:read` 基础上还需要 |
| --- | --- |
| `GET /v1/tasks?workspaceId=…`、`GET /v1/tasks/:runId`、`GET /v1/tasks/:runId/events?after=0` | — |
| `POST /v1/tasks`、`POST /v1/tasks/:runId/cancel`、`POST /v1/tasks/:runId/retry` | `runs:write` |
| `POST /v1/tasks/:runId/decision` | `approvals:write` |

创建请求提交归属工作区、标题、说明、场景和 `Idempotency-Key`。SQLite 先保存创建意向，重复提交或重启时复用同一个 Agent 内部幂等键。Agent 实际运行产生的 `runId` 是工单任务的查询入口。审批只提交决定，BFF 验证待审工具及授权结果与原工单计划一致，之后由后台按 `runId` 幂等创建 Go 任务。Go 的队列已满时保留这次派发并退避重试，任务提示写明满的是工作区、用户、租户还是全部租户。首次派发后一直没有收到结果时，7 天内按原 `runId` 重放。超过 7 天只向 Go 查询这项任务，查不到就标记失败，不再创建。这个期限与 Go 保留防重记录的时间相同。

BFF 后台同步计划和执行状态，续办已保存的审批、派发、取消和重新执行请求。Go 管理执行、尝试和示例工单。只有死信的当前执行可以重新执行，调用时携带其 `executionId` 和新的 `Idempotency-Key`，历史执行继续保留。Go 按容量清理过的任务不能再重新执行，返回 `409`，需要新建工单计划。

任务详情提供当前状态及各轮执行。事件接口使用独立游标增量读取，BFF 计划与审批事件排在 Go 执行历史之前。最初请求的有效 `traceparent` 中的 trace ID 会一直保留，供 Agent 运行、Go 任务、每轮执行和事件串联。

## 企业集成

同时配置 `ENTERPRISE_URL` 和 `ENTERPRISE_INTERNAL_TOKEN` 启用工作台的企业入口。BFF 校验身份和工作区归属后，通过固定的本机地址把可信 Edge 上下文转发给 Java。OAuth 客户端密钥及访问令牌由 Java 管理。

| 入口 | 在 `runs:read` 基础上还需要 |
| --- | --- |
| `GET /v1/enterprise?workspaceId=…` | — |
| `POST /v1/enterprise/connect`、`POST /v1/enterprise/receipts` | `runs:write` |
| `POST /v1/enterprise/receipts/:eventId/replay` | `runs:write`、`approvals:write` |

写操作均带 `Idempotency-Key`。新建投递传 `runId: null` 时使用示例工单，否则由 BFF 从同工作区已成功的任务读取工单编号和标题。死信重放提交当前死信轮次的 `deliveryId`。Java 保存企业回执和投递记录，BFF 将本地审批状态与入站审计合并到查询结果中。

`POST /v1/webhooks/enterprise` 接收 Edge 验证后的企业事件。BFF 验证内部凭据和验签标记，按事件里的租户、主体和工作区确认归属。演示故障在初始轮次返回 503 并写入尝试审计。首次成功的回调在一个 SQLite 事务内更新投影和审计并记录去重状态。相同事件已消费时返回 `duplicate: true`，该行为在 BFF 重启后继续生效。

## 桌面核对备注

`GET /v1/desktop/notes?workspaceId=…&eventId=…` 要求 `runs:read`，`POST /v1/desktop/notes` 还需要 `runs:write` 和 `Idempotency-Key`。两者只访问当前身份工作区中已消费成功的企业回执。备注从空文本和版本 0 开始。写入提交 `workspaceId`、`eventId`、`deviceId`、`baseVersion` 和 `text`。设备编号仅用于备注审计，访问权限来自 Edge 提供的可信租户和主体。正文按 Unicode 码点计数，保留首尾空白，最多 500 个码点，须包含非空白字符。

SQLite 在同一个事务内比较基线版本并追加版本、幂等键和备注审计。同工作区用原键和原参数重试时，返回首次保存的版本及当时的最近 20 条审计。相同键配不同参数返回 `409 idempotency_conflict`。使用新键提交旧基线返回 `409 invalid_request`，客户端应重新读取最新版本并让用户决定如何处理冲突。企业回执及原审批审计仍由企业入口返回。
