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

部署时由一个 BFF 进程负责该 SQLite 文件和短票。工作台通过 Rust Edge 访问 HTTP 和 WebSocket。BFF 的 `/healthz` 用于本机就绪探针。

## 数据与权限

每个租户内的每个主体都有一个默认工作区。BFF 用 Edge 提供的租户和主体查工作区、会话和运行。路由还会检查操作权限。读取及换票要求 `runs:read`，创建和取消要求 `runs:write`，审批要求 `approvals:write`。WebSocket 握手消耗短票，订阅时再次检查资源归属。

会话建立时先保存本地记录。首次创建运行经 Realtime Gateway 进入 Agent Core，返回后把上游会话 ID 与本地会话绑定。之后同一会话创建运行复用这个上游会话。BFF 保存运行元数据，Agent Core 执行运行、处理审批决定并生成事件序号。

创建运行时通过 `Idempotency-Key` 标识当前提交。在同一租户和主体下，使用同一会话、输入和键重试，会返回已有运行的当前状态。上游请求超时后，继续使用原键和原输入来确认本次是否已创建。BFF 会把首次提交参数和上游会话映射保存到 SQLite，供进程重启后恢复。

`GET /v1/runs/:runId/events?after=0` 每次返回最多 200 条事件，按上游 `seq` 排序。取下一页时，把最后一条事件的 `seq` 放入 `after`。回读过的事件保存到 SQLite，方便下次补读。
