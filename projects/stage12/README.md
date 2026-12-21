# 企业智能运营工作台 · G0 与 G1

从仓库根目录运行下面的命令，可以单独验证网关与策略边车。测试会启动两个 Rust 服务和一个本地模拟身份提供方，结束后关闭它们并输出 JUnit 报告路径。

```bash
node projects/stage12/check-edge.mjs
```

## 从一条请求读懂服务分工

1. 工作台携带 Bearer 凭据请求 `GET /v1/runs/preview`。对照 [OpenAPI](../../packages/contracts/openapi.yaml) 和 [公共契约](../../packages/contracts/README.md) 阅读响应。
2. [Rust Edge Gateway](../edge-gateway/rust/README.md) 验证 API Key 或 JWT，从可信身份取得租户、主体和权限。客户端自报的租户或权限不能覆盖它们。
3. Edge 将请求上下文传给 [Policy Sidecar](../edge-policy-rust/README.md) 的 `POST /internal/policy/check`。边车检查权限、来源和配额，不接收外部 Bearer 凭据。
4. 通过时只返回预览上下文。拒绝时可按请求 ID 追踪原因。遇到 429 时按 `Retry-After` 等待，边车不可用或超时时网关拒绝本次预览。详细预期见 [HTTP 故障矩阵](edge-tests.md)。

预览不创建运行记录。资源归属、业务权限和数据落库由后续 G2 的 Node BFF 承担。

## 本地数据服务

G1 的 HTTP 测试不依赖数据库。如需单独验证 G0 的数据服务，可在仓库根目录运行以下命令。

```bash
docker compose -f projects/stage12/compose.yaml up --wait
docker compose -f projects/stage12/compose.yaml ps
docker compose -f projects/stage12/compose.yaml down
```

`compose.yaml` 只提供 Stage 12 本地开发所需的 PostgreSQL 和 Redis。业务服务在对应课程中逐步加入，服务健康检查必须作为 Compose 的 `depends_on` 条件。

默认端口使用 55432 和 56379，避免占用常见的本机 PostgreSQL 和 Redis 端口。密码只用于本地课程环境，生产部署必须改为外部 secret。
