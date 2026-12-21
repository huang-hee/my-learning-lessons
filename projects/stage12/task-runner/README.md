# Stage 12 Go 工单执行器

Node BFF 收到 Agent 工具的审批确认后，把计划交给这个服务。Go 为每个任务保存执行记录、尝试和事件，成功时创建一张本地示例复核工单。工作台从 BFF 查看进度和历史。

## 启动

```sh
go build -o /tmp/stage12-task-runner .
HOST=127.0.0.1 PORT=9914 DB_PATH=/tmp/stage12-tasks.json \
  TASK_INTERNAL_TOKEN=local-demo-task-token /tmp/stage12-task-runner
```

工作台从仓库根目录执行 `node projects/stage12/dev.mjs`，由启动脚本配置 Go 和 BFF 的内部凭据。单独运行需要 Go 1.23 或更高版本。服务只监听 IPv4 回环地址。数据库文件支持同一台机器上的单个进程写入，适合 macOS 和 Linux 的本机工作台。

## 内部接口

除 `GET /healthz` 外，请求需要 `x-task-token` 和 `x-edge-context`。后者是以无填充 Base64URL 编码的 Edge 上下文，至少含 `requestId`、`tenantId`、`subjectId` 和 `scopes`。任务按租户、主体和工作区隔离。查询需要 `runs:read`，写入还需要 `runs:write`。

| 请求 | 输入 | 行为 |
| --- | --- | --- |
| `POST /v1/jobs` | `workspaceId`、`runId`、`traceId`、`title`、`description`、`scenario` | 首次创建返回 201，同一工作区归属、运行 ID 和计划重放返回 200 |
| `GET /v1/jobs/:runId?workspaceId=...` | 工作区 ID | 返回任务、所有执行和连续事件 |
| `POST /v1/jobs/:runId/cancel` | `workspaceId` | 可取消排队、运行和等待重试的任务 |
| `POST /v1/jobs/:runId/retry` | `workspaceId`、当前 `executionId` 和请求头 `Idempotency-Key` | 只对死信任务开启新的执行。同键重放不会增加执行 |

写入和查询成功时均返回 `{job}`。事件序号从 1 开始，并通过 `runId`、`jobId`、`executionId`、`attempt` 和 `traceId` 关联。事件时间使用 UTC。标题和说明由 BFF 规范化并审批，Go 校验后原样保存。

## 执行与恢复

- 两个 worker 并发。单个任务的一次执行最多尝试三次，失败后分别等待约 0.5 秒和 1 秒，第三次失败进入死信。手动重试沿用原任务和审批参数，追加执行记录。
- `normal` 约 1.5 秒成功。`slow` 约 12 秒完成，执行中可取消。`timeout_once` 第一次触发真正的 context 超时，自动重试后成功。`always_fail` 的初次执行进入死信，手动开启新执行时模拟下游恢复。
- worker 领取任务时获得租约。成功、失败和取消都先持久化。重启会记录上一次运行中断，并根据尝试次数继续退避或进入死信。取消后或租约过期后，旧 worker 的结果会被丢弃。
- 示例工单和成功状态写在同一个原子快照里。工单号按任务排队的接收顺序从 `WO-1001` 预留，成功前不可见。取消或死信可能留下跳号。快照内另存独立的工单 ID。
- 最多保存 512 个任务。全局最多 64 个未完成任务，每个租户、主体和工作区组合最多 8 个。每个任务最多 8 次执行。未完成队列达到上限时，可在其他任务完成后重试请求。历史库达到上限后保留既有记录。

```sh
go test -race ./...
```
