# Edge HTTP 契约与故障测试

在仓库根目录使用项目要求的 Node.js 版本和 Rust 1.89 或更高版本运行。

```bash
node projects/stage12/check-edge.mjs
```

脚本用 `cargo build --locked` 编译 Edge Gateway 和 Policy Sidecar。默认构建目录是 `projects/stage12/target/edge-http`，也可用 `CARGO_TARGET_DIR` 指定缓存目录。两个 Rust 服务、Node Mock Identity Provider 和模拟 BFF 只监听本机回环地址，端口由系统分配。Mock 发布当前 RSA 公钥组成的 JWKS，测试在内存中生成 RSA 私钥和签发 JWT。模拟 BFF 回显受信请求上下文和路由，便于核对 Edge 转发。测试结束后关闭服务，任一用例失败时退出码为 1。

JUnit 默认写入系统临时目录中新建的 `stage12-edge-*/junit.xml`，绝对路径会显示在终端。CI 可指定输出文件。

```bash
EDGE_JUNIT_PATH=artifacts/stage12-edge.xml node projects/stage12/check-edge.mjs
```

## 故障矩阵

| 场景 | 触发方式 | HTTP 断言 |
| --- | --- | --- |
| 健康检查 | 访问两个服务的 `/healthz` | 无须凭据，返回 200 和 `{"status":"ok"}` |
| 缺少或无效凭据 | 访问 `/v1/runs/preview`，省略或提交错误的 Bearer 凭据 | 401、`WWW-Authenticate: Bearer`，并保留请求 ID，边车未收到请求 |
| JWKS 缓存 | 先访问 `/v1/edge-context` 填充缓存，再让 Mock JWKS 返回 503 | 同一 `kid` 的有效 JWT 仍成功，JWKS 请求数不增加 |
| 密钥轮换 | Mock 仅发布新 `kid` 的公钥，提交新 JWT，再重放旧 JWT | 新 `kid` 触发一次刷新并成功，缓存命中新密钥后旧 JWT 返回 401 |
| 错误 Audience | 使用正确的私钥签发错误 `aud` 的 JWT | 401，边车未收到请求 |
| 权限不足 | 用只有 `runs:write` 的 JWT 请求预览，同时传入声称有 `runs:read` 的请求头 | 403，策略原因是 `insufficient_scope` |
| 身份、审计与 Trace | 带请求 ID、`traceparent` 和允许的 Origin 请求预览，同时传入与 JWT 不同的租户和主体 | 200，预览、策略请求和边车审计使用 JWT 对应的租户和主体，保留请求 ID 和 Trace，边车未收到 Bearer 凭据 |
| API Key 和 Origin | 用有效 API Key 请求预览，再用有效 JWT 和白名单外的 Origin 请求预览 | API Key 预览返回 200，白名单外请求返回 403，策略原因为 `origin_denied` |
| 已授权租户切换 | 用同一个演示凭据读取 `/v1/tenants`，再用 `X-Stage12-Tenant` 选择租户 | 默认租户在首位，列表 `no-store`，策略审计按每个请求所选择的租户记录。普通 Key 和演示凭据越权切换返回 403，合并的多值选择头返回 400 |
| OIDC 租户权限 | 用签发的 JWT 声明额外只读租户，切换后尝试写入，再伪造会员请求头 | 有授权才可选择，额外租户不继承默认租户的写权限，重复签名授权声明返回 401 |
| 默认租户不可读 | 用默认租户只有写权限、另外授权可读租户的 JWT 读取目录，并分别省略或传入选择头请求工作区 | 目录只返回可读租户并保留凭据默认 ID。业务请求须显式选择可读租户。目录显式选择不可读租户或没有可读租户时返回 403 |
| 工作区、Agent 项目和实时票据转发 | 在授权的额外租户操作工作区、项目和票据接口 | 边车按对应读写策略检查。BFF 收到选定租户和已认证主体，客户端的伪造身份头和租户选择头不会下传 |
| 限流 | 同一租户超过真实边车的固定窗口配额 | 429，`Retry-After` 与边车返回的等待秒数一致 |
| 边车超时 | 本机策略中转接收 Edge 的请求后保持连接 | 504，错误可重试 |
| 边车不可用 | 停止真实边车，或以空 `POLICY_URL` 启动 Edge | 预览返回 503，边车故障期间 Edge 健康端点仍返回 200 |
| Webhook 验签与重放 | 向真实边车提交有效签名、修改后的请求体、重复请求（含大写十六进制签名）和超窗签名 | 原样首次 200，重复 409，修改请求体或超窗均返回 401 |

策略中转将正常策略请求交给真实边车，并记录请求和边车响应以验证审计契约。
