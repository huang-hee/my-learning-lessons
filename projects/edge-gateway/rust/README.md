# Rust Edge Gateway

第十二批工作台的 Rust 入口服务，负责鉴权、策略检查和白名单转发。运行数据与资源归属由 Node BFF 管理。

## 启动

至少配置一种鉴权方式：

```sh
API_KEYS=demo-key cargo run
```

在 [Policy Sidecar](../../edge-policy-rust/README.md) 运行后，可启动 Edge 并请求预览：

```sh
API_KEYS=demo-key POLICY_URL=http://127.0.0.1:4071/internal/policy/check cargo run
```

```sh
curl -H 'Authorization: Bearer demo-key' -H 'X-Request-Id: req-demo' \
  http://127.0.0.1:4070/v1/runs/preview
```

Edge 默认监听 `127.0.0.1:4070`。`HOST` 和 `PORT` 可覆盖默认值，`PORT=0` 由系统分配端口，实际地址输出到标准错误。`HOST` 可以是 IP 或主机名。主机名解析出多个地址时只监听第一个可用的，`localhost` 在有些系统上先得到 `::1`，这时用 `127.0.0.1` 连不上。

配置在启动时全部检查。只有空白的值按没有配置处理，值不合法、只配了一半或端口被占用时不启动，在标准错误写一行「Edge Gateway 启动失败：……」，指出是哪个变量，以退出码 1 结束。说明里不带密钥的内容。`API_KEYS`、`G2_DEMO_KEY` 和 `BFF_INTERNAL_TOKEN` 只能包含可见的 ASCII 字符，因为它们要写进请求头。

OIDC 身份由外部 Provider 签发，Edge 验证时需要同时配置 `OIDC_JWKS_URL`、`OIDC_ISSUER` 和 `OIDC_AUDIENCE`。

```sh
API_KEYS=demo-key OIDC_JWKS_URL=http://127.0.0.1:4080/.well-known/jwks.json \
OIDC_ISSUER=http://127.0.0.1:4080 OIDC_AUDIENCE=workbench cargo run
```

### 外部请求与代理

Edge 不读取 `HTTP_PROXY`、`HTTPS_PROXY` 和 `ALL_PROXY`。发给策略边车和 BFF 的请求带有用户与租户身份，始终直连。身份服务在外网、必须经过代理时，用 `OIDC_JWKS_PROXY` 写明代理地址，例如 `http://proxy.internal:3128`。它只用于读取 JWKS，JWKS 地址是本机时仍然直连。

### 连接限制

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MAX_CONNECTIONS` | `1024` | 同时打开的连接数，包括已升级为 WebSocket 的连接。到上限后，新连接直接关闭 |
| `HEADER_TIMEOUT_MS` | `30000` | 等待一个完整请求头的时间，到时间后关闭连接。空闲的长连接也按它关闭 |

请求行和请求头合计最多 64 KiB，超过时返回 431。限制按进程计算，不区分来源地址。需要按来源限制时，在 Edge 前面的负载均衡上配置。

### 停机

收到 SIGTERM 或 SIGINT 后：

1. 关闭监听端口，新连接会被拒绝。
2. 立即断开空闲连接和 WebSocket。Edge 不解析 WebSocket 消息，不能插入关闭帧，浏览器看到的关闭码是 `1006`，按断线重连处理。
3. 等在途请求处理完，最多 `SHUTDOWN_TIMEOUT_MS`，默认 3000 毫秒。到时仍没完成的直接断开。
4. 以退出码 0 结束，包括到了期限的情况。

进程管理工具强制结束进程的时限要比 `SHUTDOWN_TIMEOUT_MS` 长。转发到 BFF 的请求最长 15 秒，需要让它们全部完成时把这个值调大。

### 上游失败日志

调用策略边车、BFF 或身份服务失败时，在标准错误写一行 JSON。

```json
{"durationMs":1,"err":"Connection refused (os error 61)","error":"connect","level":40,"method":"GET","msg":"调用上游失败","path":"/v1/workspaces","requestId":"req-demo","target":"bff","time":1797913407600}
```

| 字段 | 说明 |
| --- | --- |
| `target` | `policy`、`bff` 或 `jwks` |
| `error` | `timeout` 超时，`connect` 连不上，`transport` 连上之后中断，`invalid_response` 状态码、大小或内容不符合约定 |
| `err` | 最里层的错误原因 |
| `requestId`、`trace_id` | 和响应头 `x-request-id`、`traceparent` 对应。多个请求共用一次 JWKS 读取，所以 `jwks` 没有这两项 |
| `method`、`path` | 发给上游的方法和路径，不带查询参数 |
| `durationMs` | 从发出调用到失败的毫秒数 |

日志不含凭据、WebSocket 票据、请求头和请求体。边车明确拒绝、BFF 返回的业务错误不是调用失败，不写。没有配置 `POLICY_URL` 或策略并发已满时没有发出调用，也不写。

## 公开接口

- `GET /healthz` 不需要鉴权，返回 `{"status":"ok"}`。
- `GET /v1/edge-context` 需要 `Authorization: Bearer <API key 或 JWT>`，返回标准化的 `subject`、`tenant_id`、`scopes` 和 `method`。
- `GET /v1/tenants` 需要 Bearer 凭据和 `runs:read` 策略授权，返回 `{ tenants, defaultTenantId }`。`tenants` 只包含可读租户，每项包含 `id`、`name` 与 `canWrite`。默认租户可读时排首位。省略选择头且默认租户不可读时，目录使用首个可读租户做策略检查，`defaultTenantId` 仍返回凭据的默认 ID。业务请求省略选择头时仍使用默认租户。
- `GET /v1/runs/preview` 需要 Bearer 凭据和 `runs:read` 策略授权。成功返回 `requestId`、`tenantId`、`subjectId`、`scopes`，请求带有有效长度的 `traceparent` 时也会返回该字段。

配置的 API Key 在启动时计算 SHA-256，运行时通过摘要匹配。`API_KEYS` 使用固定租户 `api-key` 和只读权限 `runs:read`。可为本地课程显式设置 `G2_DEMO_KEY`，该身份的默认租户是 `g2-demo`，在已授权租户中具有 `runs:read`、`runs:write` 和 `approvals:write`。同一凭据出现在两个配置中时按 `API_KEYS` 识别。

JWT 仅接受 RS256，按 `kid` 从 JWKS 选择公钥，校验签名、`iss`、`aud`、`exp`、可选的 `nbf`，并检查身份的格式。`tenant_id` 是 1～128 个可见 ASCII 字符，不含逗号。`sub` 是 1～128 个字符，首尾没有空白，不含控制字符和零宽等不可见字符。每一项权限非空，只含可见 ASCII 字符。任何一项不符合时整份令牌无效，返回 401，不修剪也不纠正。Provider 轮换时使用新 `kid`，仍在缓存有效期内的旧公钥可验证尚未过期且满足其他条件的旧 token。业务请求按签名令牌中的 Scope 校验。

公钥的取得和缓存规则如下。

- 清单只保留能校验 RS256 的公钥，即 `kty` 为 `RSA`，`use` 缺省或为 `sig`，`alg` 缺省或为 `RS256`，且 `kid`、`n`、`e` 齐全。其他公钥逐个忽略。
- 缓存有效期为 5 分钟。同一时间最多有一个读取请求，超时为 5 秒，响应最大 256 KiB。
- 陌生的 `kid` 会触发刷新，两次刷新至少相隔 30 秒，其间的陌生 `kid` 直接返回 401。
- 读取失败后 5 秒内不再重试。缓存过期而读取失败时，继续使用取得不超过 15 分钟的旧清单。没有可用的旧清单时返回 503，表示无法判断凭据是否有效，客户端应保留凭据稍后重试。

签发方可在 JWT 的 `tenant_memberships` 中用 `{ tenant_id, name, scopes }` 列出额外租户。每个租户 ID 仅出现一次，权限单独配置。发送 `X-Stage12-Tenant` 选择已授权的租户，省略时使用凭据的默认租户。选择头仅接受一个值，长度为 1～128 个可见 ASCII 字符，不接受逗号。选择未经授权租户时返回 `403`，该请求不会继续交给策略边车或 BFF。实时连接沿用 `/v1/tickets` 签发时的租户。演示 Key 授权晴川商旅和海岬商贸，普通 Key 仅授权其默认租户。

## 预览策略

Edge 将 `runs.read`、请求 ID、Trace、可信身份、Origin 和声明的 Content-Length 通过 HTTP POST 交给 `POLICY_URL`。该 URL 必须包含完整路径 `/internal/policy/check`。预览资源的租户来自鉴权上下文，客户端提供的租户、主体和权限头或查询参数均无效。预览只传递声明的请求体长度，业务写入路由需要另行执行请求体字节限制。

Edge 仅在策略允许且审计上下文与请求一致时返回成功。`POLICY_TIMEOUT_MS` 默认 1000 毫秒，涵盖完整策略响应。每个 Edge 实例最多并行处理 `POLICY_MAX_IN_FLIGHT` 个策略调用，默认 32。

| HTTP 状态 | 错误码 | 触发条件 |
| --- | --- | --- |
| 401 | `unauthorized` | 凭据缺失或无效 |
| 403 | `policy_denied` | Sidecar 拒绝，例如缺少 Scope 或 Origin 不在白名单 |
| 413 | `invalid_request` | 声明的请求体长度超出策略限制 |
| 429 | `rate_limited` | Sidecar 按成员或租户限流，Edge 在 `Retry-After` 返回等待秒数 |
| 503 | `upstream_unavailable` | Sidecar 未配置、不可用、响应无效，Edge 的策略调用并发已满，或者取不到 JWKS（带 `Retry-After`） |
| 504 | `timeout` | 策略调用超时 |

错误响应包含 `error.code`、`error.message`、`error.requestId` 和 `error.retryable`。明确的策略拒绝还带有 `error.details.policyCode`。

## 工作台业务入口

从仓库根目录运行 `node projects/stage12/dev.mjs` 可启动完整工作台。单独启动 Edge 时，通过 `BFF_URL` 配置 BFF 服务地址，例如 `http://127.0.0.1:4072`，并在 Edge 和 BFF 设置相同的 `BFF_INTERNAL_TOKEN`。业务 HTTP 路由通过 `POLICY_URL` 检查权限、来源和租户配额，工作台的浏览器来源需同时配置在 Sidecar 和 BFF 的 `ALLOWED_ORIGINS`。

| 方法与路径 | 策略操作 | 所需 Scope |
| --- | --- | --- |
| `GET /v1/workspaces`、`GET /v1/sessions`、`GET /v1/runs` | `runs.read` | `runs:read` |
| `POST /v1/workspaces` | `runs.create` | `runs:write` |
| `GET /v1/agent-projects` | `runs.read` | `runs:read` |
| `POST /v1/agent-projects`、`POST /v1/agent-projects/{projectId}/draft`、`POST /v1/agent-projects/{projectId}/publish`、`POST /v1/agent-projects/{projectId}/rollback` | `runs.create` | `runs:write` |
| `GET /v1/runs/{runId}`、`GET /v1/runs/{runId}/events` | `runs.read` | `runs:read` |
| `POST /v1/sessions`、`POST /v1/runs` | `runs.create` | `runs:write` |
| `POST /v1/runs/{runId}/cancel` | `runs.cancel` | `runs:write` |
| `POST /v1/runs/{runId}/approvals/{callId}` | `approvals.decide` | `approvals:write` |
| `POST /v1/tickets` | `runs.read` | `runs:read` |
| `GET /v1/ws?ticket=…` | BFF 校验单次短票与 Origin | 换票时校验 `runs:read` |
| `GET /v1/knowledge/documents`、`GET /v1/knowledge/documents/{sourceId}` | `runs.read` | `runs:read` |
| `POST /v1/knowledge/search`、`POST /v1/knowledge/plans` | `runs.read` | `runs:read` |
| `POST /v1/knowledge/documents`、`POST /v1/knowledge/documents/{sourceId}/rollback` | `runs.create` | `runs:write` |
| `GET /v1/tasks`、`GET /v1/tasks/{runId}`、`GET /v1/tasks/{runId}/events` | `runs.read` | `runs:read` |
| `POST /v1/tasks`、`POST /v1/tasks/{runId}/retry` | `runs.create` | `runs:read`、`runs:write` |
| `POST /v1/tasks/{runId}/cancel` | `runs.cancel` | `runs:read`、`runs:write` |
| `POST /v1/tasks/{runId}/decision` | `approvals.decide` | `runs:read`、`approvals:write` |
| `GET /v1/enterprise?workspaceId=…` | `runs.read` | `runs:read` |
| `POST /v1/enterprise/connect`、`POST /v1/enterprise/receipts` | `runs.create` | `runs:read`、`runs:write` |
| `POST /v1/enterprise/receipts/{eventId}/replay` | `approvals.decide` | `runs:read`、`runs:write`、`approvals:write` |
| `GET /v1/desktop/notes?workspaceId=…&eventId=…` | `runs.read` | `runs:read` |
| `POST /v1/desktop/notes` | `runs.create` | `runs:read`、`runs:write` |

HTTP 转发保留路径、查询、请求体和 `Content-Type`、`Idempotency-Key`、`Origin`、`traceparent`。Edge 从已验证身份构建 `Stage12RequestContext`，用无填充的 base64url 写入 `x-edge-context`，并以 `x-edge-token` 携带内部凭据。凭据是 JWT 时，上下文的 `credentialExpiresAt` 为令牌的 `exp`（Unix 秒），API Key 没有过期时间，不带这一项。客户端提供的身份头和内部凭据头均不参与转发。创建运行、创建任务和重新执行任务时必须提供一个 `Idempotency-Key`，最长 255 个字符，只允许空格和 ASCII 可见字符，且至少包含一个可见字符。Edge 在编码上下文前校验收到的键，创建运行的必填校验与幂等处理由 BFF 执行。

知识库路由通过同一个 BFF 转发，`workspaceId` 归属由 BFF 检查。查询和计划预览使用读权限，批准执行沿用运行和审批路由。`sourceId` 路径段最多 128 个 ASCII 字符，只允许字母、数字、连字符和下划线，编码后的路径段会在转发前拒绝。

Edge 将任务请求转发给 BFF，由 BFF 检查工作区及任务归属、处理审批与调度 Go 执行器。Edge 将详情、事件及操作路径中的 `runId` 写入可信上下文。`runId` 使用与 `sourceId` 相同的路径字符规则。任务的 `traceId` 由 BFF 从有效的 `traceparent` 提取，无有效值时生成。BFF 的任务错误按原 HTTP 状态与工作台错误信封返回，Edge 自身的鉴权、方法校验、策略或转发错误使用同一错误信封。

企业业务写入要求 `Idempotency-Key`。重放路径的 `eventId` 使用与 `sourceId` 相同的路径字符规则。工作区和企业回执的归属由 BFF 核对。

保存桌面核对备注时，Edge 要求 `Idempotency-Key`。两种备注操作都检查权限后转发给 BFF。工作区归属、回执消费状态、版本和幂等结果由 BFF 核对。

Edge 限制知识库路由的实际请求体为 64 KiB、企业业务与企业 Webhook 为 16 KiB、其余业务 HTTP 路由为 1 MiB。限制覆盖分块上传，读取时限为 5 秒。转发到 BFF 的 HTTP 请求与 WS 握手时限为 15 秒，HTTP 响应体上限 8 MiB。策略限流沿用预览接口的 429 和 `Retry-After`。

WS 客户端先用 Bearer 凭据换短票，再发送带票据查询和 Origin 的 HTTP/1.1 升级请求。Edge 重建内部凭据，BFF 检查票据、Origin 与订阅权限。BFF 接受升级后，Edge 双向透传实时连接，不解析其中的消息。令牌到期后结束连接由 BFF 负责，依据是换票请求上下文里的 `credentialExpiresAt`。

## 企业 Webhook

企业服务使用 `POST /v1/webhooks/enterprise`，以 `application/json` 发送原始请求体。该入口使用 `x-webhook-timestamp` 和 `x-webhook-signature` 鉴权，验签请求发往 `POLICY_URL` 同一服务的 `/internal/webhook/verify`。验签在鉴权之前执行，每个 Edge 实例最多并行 8 个，与业务请求的策略调用分开计数。时间窗口、签名和签名重放规则见 [Policy Sidecar](../../edge-policy-rust/README.md#webhook-验签)。

验签通过后，Edge 只向配置的 BFF 同一路径转发原始请求体，随请求生成新的 `x-request-id`，附上内部 `x-edge-token` 和 `x-enterprise-verified: 1`。这两个头由 Edge 设置，企业入口拒绝客户端传入。BFF 校验可信凭据并处理具体的回执及事件幂等。无效签名返回 401，已使用的签名返回 409，策略服务不可用返回 503。
