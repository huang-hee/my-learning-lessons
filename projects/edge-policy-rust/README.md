# Edge Policy Rust

Rust Edge Gateway 使用的无状态策略库。它提供可从 HTTP 中间件和策略边车复用的纯函数，不读取业务数据库，也不签发用户身份。

## 能力

- `RequestContext` 统一保存 request、subject、tenant、scope 和 trace 上下文
- 请求体、请求头和 Origin 白名单校验
- Scope 与租户一致性判断
- 固定窗口限流，并返回剩余次数和重试等待时间
- Webhook `HMAC-SHA256` 签名生成和校验
- 统一 `PolicyResult` 代码，便于 Edge 转换成 HTTP 403、413、429 或 401
- 审计字段生成，避免策略层丢失 requestId、tenantId 和 traceparent

Edge Gateway 负责把 HTTP 请求转换为策略输入，再把 `PolicyResult` 映射成公开响应。策略库只处理策略所需的数据，业务资源归属和审批状态由 BFF 或领域服务判断。Sidecar 的内部 HTTP 端点假定只允许 Edge 通过受控内部网络访问，身份真实性由 Edge 的鉴权中间件提供，Sidecar 本身不签发身份。

## Web/JSON 契约

`contracts/policy-request.json` 和 `contracts/policy-response.schema.json` 定义策略边车的最小输入输出。HTTP 接入层可以使用 `POST /internal/policy/check`，请求体遵循 request 样例，响应通过 JSON Schema 校验。

Webhook 签名格式为 `sha256=<lowercase-hex>`。签名内容按 `timestamp + "." + body` 拼接，时间戳必须落在配置的允许窗口内。空 secret 会返回配置错误，签名校验不会触发 panic。

## 本地验证

```bash
CARGO_HOME=/private/tmp/mll-cargo-policy cargo test --manifest-path projects/edge-policy-rust/Cargo.toml
CARGO_HOME=/private/tmp/mll-cargo-policy cargo clippy --manifest-path projects/edge-policy-rust/Cargo.toml --all-targets -- -D warnings
```
