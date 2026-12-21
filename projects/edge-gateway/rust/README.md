# Rust Edge Gateway

第十二批 12.4～12.5 的 Rust 平台边界服务。服务提供健康检查和 `GET /v1/edge-context` 诊断端点，业务 API 由后续 Node BFF 接入。

## 启动

至少配置一种鉴权方式：

```sh
API_KEYS=demo-key cargo run
```

OIDC 验证需要同时配置 `OIDC_JWKS_URL`、`OIDC_ISSUER` 和 `OIDC_AUDIENCE`。Edge 只验证外部身份并生成租户、Scope 上下文，身份签发由 OIDC Provider 负责。

```sh
API_KEYS=demo-key OIDC_JWKS_URL=http://127.0.0.1:4080/.well-known/jwks.json \
OIDC_ISSUER=http://127.0.0.1:4080 OIDC_AUDIENCE=workbench cargo run
```

## 公开接口

- `GET /healthz` 不需要鉴权，返回 `{"status":"ok"}`。
- `GET /v1/edge-context` 需要 `Authorization: Bearer <API key 或 JWT>`，返回标准化的 `subject`、`tenant_id`、`scopes` 和 `method`。

API Key 只保存 SHA-256，响应不会返回原始密钥。JWT 只接受 RS256，校验 `kid`、JWKS、issuer、audience、exp、nbf 和 tenant_id。
