# Rust Edge Gateway

第十二批 12.4～12.7 的 Rust 平台边界服务，负责入口鉴权、可信请求上下文和基础策略检查。运行列表预览用于演示 Edge 与 Policy Sidecar 的 HTTP 调用，实际运行数据、资源归属和业务权限由 Node BFF 负责。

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

Edge 默认监听 `127.0.0.1:4070`。`HOST` 和 `PORT` 可覆盖默认值，`PORT=0` 由系统分配端口，实际地址输出到标准错误。

OIDC 身份由外部 Provider 签发，Edge 验证时需要同时配置 `OIDC_JWKS_URL`、`OIDC_ISSUER` 和 `OIDC_AUDIENCE`。

```sh
API_KEYS=demo-key OIDC_JWKS_URL=http://127.0.0.1:4080/.well-known/jwks.json \
OIDC_ISSUER=http://127.0.0.1:4080 OIDC_AUDIENCE=workbench cargo run
```

## 公开接口

- `GET /healthz` 不需要鉴权，返回 `{"status":"ok"}`。
- `GET /v1/edge-context` 需要 `Authorization: Bearer <API key 或 JWT>`，返回标准化的 `subject`、`tenant_id`、`scopes` 和 `method`。
- `GET /v1/runs/preview` 需要 Bearer 凭据和 `runs:read` 策略授权。成功返回 `requestId`、`tenantId`、`subjectId`、`scopes`，请求带有有效长度的 `traceparent` 时也会返回该字段。

配置的 API Key 在启动时计算 SHA-256，运行时通过摘要匹配。演示 API Key 使用固定租户 `api-key` 和 `runs:read`。JWT 仅接受 RS256，按 `kid` 从 JWKS 选择公钥，校验签名、`iss`、`aud`、`exp`、可选的 `nbf`，并要求非空的 `sub` 和 `tenant_id`。JWKS 缓存有效期为 5 分钟，遇到陌生的 `kid` 会刷新。Provider 轮换时使用新 `kid`，仍在缓存有效期内的旧公钥可验证尚未过期且满足其他条件的旧 token。

## 预览策略

Edge 将 `runs.read`、请求 ID、Trace、可信身份、Origin 和声明的 Content-Length 通过 HTTP POST 交给 `POLICY_URL`。该 URL 必须包含完整路径 `/internal/policy/check`。预览资源的租户来自鉴权上下文，客户端提供的租户、主体和权限头或查询参数均无效。预览只传递声明的请求体长度，业务写入路由需要另行执行请求体字节限制。

Edge 仅在策略允许且审计上下文与请求一致时返回成功。`POLICY_TIMEOUT_MS` 默认 1000 毫秒，涵盖完整策略响应。每个 Edge 实例最多并行处理 `POLICY_MAX_IN_FLIGHT` 个策略调用，默认 32。

| HTTP 状态 | 错误码 | 触发条件 |
| --- | --- | --- |
| 401 | `unauthorized` | 凭据缺失或无效 |
| 403 | `policy_denied` | Sidecar 拒绝，例如缺少 Scope 或 Origin 不在白名单 |
| 413 | `invalid_request` | 声明的请求体长度超出策略限制 |
| 429 | `rate_limited` | Sidecar 限流，Edge 在 `Retry-After` 返回等待秒数 |
| 503 | `upstream_unavailable` | Sidecar 未配置、不可用、响应无效，或 Edge 的策略调用并发已满 |
| 504 | `timeout` | 策略调用超时 |

错误响应包含 `error.code`、`error.message`、`error.requestId` 和 `error.retryable`。明确的策略拒绝还带有 `error.details.policyCode`。
