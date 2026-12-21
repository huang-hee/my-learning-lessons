# Agent 服务核心：Node 参考实现

按 `../spec/README.md` 实现，零运行时依赖：HTTP 用 `node:http`，存储用 `node:sqlite`，模型请求用内置 `fetch`。

```bash
pnpm mock-llm                                    # 另开一个终端启动模拟模型
pnpm --filter @mll/agent-core-node start         # 读取 demo.env，监听 http://127.0.0.1:4020
pnpm contract --target projects/agent-core/node  # 跑契约测试
pnpm --filter @mll/agent-core-node test          # 内部逻辑的单测
```

## 目录

| 位置 | 职责 |
| --- | --- |
| `src/main.ts` | 启动、退出 |
| `src/config.ts` | 从环境变量读取配置 |
| `src/app.ts` | 组装全部依赖 |
| `src/db/` | 打开数据库、事务、建表、独占数据文件（`<DB_PATH>.lock`） |
| `src/store/` | 每张表的读写，只做数据存取 |
| `src/events/` | 事件总线；事件的唯一写入口（先落库再推送、终态只有一个） |
| `src/services/` | 发起任务、取消、确认工具调用、幂等键 |
| `src/runner/` | 执行器：请求模型、处理工具调用、等待确认、重启恢复 |
| `src/llm/` | 读取 SSE、拼接流式分片、请求模型 |
| `src/tools/` | 内置工具和四则运算解析器 |
| `src/http/` | 服务器、路由、鉴权、跨域、续传游标、错误与序列化 |
| `src/routes/` | 各接口的 HTTP 处理，只读参数、调用业务函数、写响应 |

- 默认只监听 `127.0.0.1`；在容器里运行时设置 `HOST=0.0.0.0`。
- 同一个数据文件同时只能有一个实例。再开一个实例时，换端口并指定另一个数据文件，如 `PORT=4021 DB_PATH=./data/agent-core-4021.db`。

## 任务中心的工单审批

BFF 用原有 `POST /v1/runs` 发起工单计划。内部输入由 `[[scenario:task-ticket]] ` 和无填充 Base64URL UTF-8 JSON 拼成。载荷为 `{ title, description, scenario }`。模型只能按原计划调用 `request_ticket`，人工批准后该工具返回 `{ approved: true }`，由 BFF 根据授权结果安排 Go 执行。

`tool.approval_required` 的 `data` 包含 `call_id`、`name` 和 `arguments`。审批复用 `POST /v1/runs/:runId/approvals/:callId`，只提交 `decision`。BFF 用相同 `call_id` 匹配 `tool.completed`，并核对结果。审批记录与事件存入 SQLite，服务重启后从原调用继续等待或补齐授权结果。

关键代码用 `// region 名字` … `// endregion 名字` 标出，课文按区域名引用。
