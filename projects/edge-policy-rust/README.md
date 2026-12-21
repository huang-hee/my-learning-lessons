# Edge Policy Rust

Rust Edge Gateway 使用的策略库与边车。策略库提供可从 HTTP 中间件和边车复用的校验函数，限流和 Webhook 重放检测使用进程内状态。

## 能力

- `RequestContext` 统一保存 request、subject、tenant、scope 和 trace 上下文
- 请求体、请求头和 Origin 白名单校验
- Scope 与租户一致性判断
- 固定窗口限流，并返回剩余次数和重试等待时间
- Webhook `HMAC-SHA256` 签名生成、校验和时间窗口内的重放检测
- 统一 `PolicyResult` 代码，便于 Edge 转换成 HTTP 403、413、429 或 401
- 审计字段生成，避免策略层丢失 requestId、tenantId 和 traceparent

Edge Gateway 负责把 HTTP 请求转换为策略输入，再把 `PolicyResult` 映射成公开响应。策略库只处理策略所需的数据，业务资源归属和审批状态由 BFF 或领域服务判断。Sidecar 的内部 HTTP 端点假定只允许 Edge 通过受控内部网络访问，身份真实性由 Edge 的鉴权中间件提供，Sidecar 本身不签发身份。

## Web/JSON 契约

`contracts/policy-request.json` 和 `contracts/policy-response.schema.json` 定义策略边车的最小输入输出。HTTP 接入层可以使用 `POST /internal/policy/check`，请求体遵循 request 样例，响应通过 JSON Schema 校验。

### Webhook 验签

向边车发送 `POST /internal/webhook/verify`，启动边车时通过 `POLICY_WEBHOOK_SECRET` 注入签名密钥。请求头 `x-webhook-timestamp` 使用十进制 Unix 秒，签名输入是该时间戳、`.` 和原始请求体字节。`x-webhook-signature` 使用 `sha256=<64 位十六进制>`，十六进制字母允许大小写。时间戳与服务器时钟最多相差 300 秒，含边界。

| 状态码 | 含义 |
| --- | --- |
| `200` | 验签通过，首次收到此签名 |
| `409` | 同一有效签名已经通过验签 |
| `401` | 密钥未配置、请求头无效、时间戳超出窗口、时钟回退或签名不匹配 |
| `413` | 请求体超过 1 MiB |
| `503` | 重放缓存容量已满或无法使用 |

通过验签的签名保留到其时间戳加 300 秒的边界。缓存最多保存 10,000 条有效记录，容量满时拒绝新的有效签名，已有记录按时间过期。缓存只在单个边车进程内生效，重启后清空。该端点只负责验签，业务处理仍需独立的幂等控制。

## 本地验证

```bash
CARGO_HOME=/private/tmp/mll-cargo-policy cargo test --manifest-path projects/edge-policy-rust/Cargo.toml
CARGO_HOME=/private/tmp/mll-cargo-policy cargo clippy --manifest-path projects/edge-policy-rust/Cargo.toml --all-targets -- -D warnings
```
