# 企业智能运营工作台

## 先跑一笔差旅审批

在仓库根目录安装依赖，用 Node.js 和 Rust 启动整套服务。首次编译需要下载 Cargo 依赖。

```bash
pnpm install --frozen-lockfile
node projects/stage12/dev.mjs
```

打开终端给出的工作台链接，点击「演示差旅审批」。工作台会新建会话并发起运行。上海住宿费是每晚 680 元，示例制度上限为 650 元。点击「查看示例原文」，核对 30 元差额和引用条款，再决定是否把说明写入笔记。

- 同意保存后，Agent Core 执行 `save_note`。在运行结果中核对已保存内容，再回放到审批前。回放只能查看当时的记录，不能重做那次审批。
- 拒绝保存后，模型会说明未保存的原因。本次运行可以正常结束。拒绝一次工具调用与取消整次运行有不同的结果。
- 如需复现慢响应、断流或验证多实例续传，见[工作台联调与测试](workbench-tests.md)。按 Ctrl+C 关闭演示，本次启动的临时数据库随之清理。

## 一次运行经过哪些项目

| 边界 | 分工 | 对应课程 |
| --- | --- | --- |
| [React 主应用](web/) | 显示会话、笔记、引用与审批。历史记录和实时推送按同一运行的连续序号合并 | 12.11 |
| [Edge](../edge-gateway/rust/) 与[策略边车](../edge-policy-rust/) | 验证凭据和基础权限，按公开路径转发，隔离客户端与内部身份头 | 12.4～12.7 |
| [Node BFF](bff/) | 检查业务归属，保存会话映射、幂等记录和事件归档，逐个验证订阅 | 12.8 |
| [Agent Core](../agent-core/node/) | 保存真实的运行和工具结果，执行审批、取消，提供可恢复的 SSE 事件流 | 12.9 |
| [Realtime Gateway](../realtime-gateway/node/) | 转发创建请求并发布会话通知，复用 SSE 上游，按 WebSocket 订阅游标补发 | 12.10 |

工作台只请求同源的 `/v1`。开发服务器把 HTTP 和 WebSocket 请求交给 Rust Edge。Edge 调用策略边车做判断，允许后再转给 BFF。首次创建运行时 BFF 经由实时网关调用 Agent Core。之后的审批、取消与历史读取由 BFF 访问 Agent Core。

本地演示使用模拟模型和示例制度条文。笔记写入、归属检查和消息传递都由本地服务实际执行。BFF 与 Agent Core 使用各自的 SQLite 文件，不能相互写表。普通演示只需一个实时网关。双实例测试在实时网关之间共享 Redis，BFF 发给浏览器的外层票据仍限单个 BFF 实例使用。

## 单独验证 Rust 入口

从仓库根目录运行下面的命令，可以单独验证网关与策略边车。测试会启动两个 Rust 服务和一个本地模拟身份提供方，结束后关闭它们并输出 JUnit 报告路径。

```bash
node projects/stage12/check-edge.mjs
```

### 只读预览

1. 工作台携带 Bearer 凭据请求 `GET /v1/runs/preview`。对照 [OpenAPI](../../packages/contracts/openapi.yaml) 和 [公共契约](../../packages/contracts/README.md) 阅读响应。
2. [Rust Edge Gateway](../edge-gateway/rust/README.md) 验证 API Key 或 JWT，从可信身份取得租户、主体和权限。客户端自报的租户或权限不能覆盖它们。
3. Edge 将请求上下文传给 [Policy Sidecar](../edge-policy-rust/README.md) 的 `POST /internal/policy/check`。边车检查权限、来源和配额，不接收外部 Bearer 凭据。
4. 通过时只返回预览上下文。拒绝时可按请求 ID 追踪原因。遇到 429 时按 `Retry-After` 等待，边车不可用或超时时网关拒绝本次预览。详细预期见 [HTTP 故障矩阵](edge-tests.md)。

预览不创建运行记录。要观察资源归属、业务权限和数据落库，请通过工作台发起真正的 `POST /v1/runs`。

## 本地数据服务

G1 的 HTTP 测试不依赖数据库。如需单独验证 G0 的数据服务，可在仓库根目录运行以下命令。

```bash
docker compose -f projects/stage12/compose.yaml up --wait
docker compose -f projects/stage12/compose.yaml ps
docker compose -f projects/stage12/compose.yaml down
```

`compose.yaml` 只提供 Stage 12 本地开发所需的 PostgreSQL 和 Redis。业务服务在对应课程中逐步加入，服务健康检查必须作为 Compose 的 `depends_on` 条件。

默认端口使用 55432 和 56379，避免占用常见的本机 PostgreSQL 和 Redis 端口。密码只用于本地课程环境，生产部署必须改为外部 secret。
