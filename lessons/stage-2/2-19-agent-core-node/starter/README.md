# 2.19 Agent 服务核心（Node 版）起始代码

按 `projects/agent-core/spec/README.md` 的规格实现 Agent 服务核心。服务能启动、`/healthz` 可用，HTTP 路由、配置、模型客户端、内置工具已经写好；还没实现的函数会返回 501，消息里写明属于第几步。

```bash
pnpm lesson start 2.19   # 把起始代码复制到 workspace/2.19
pnpm lesson test 2.19    # 用契约测试判题
pnpm lesson demo 2.19    # 运行参考实现，看完整效果
```

## 分步实现

按顺序完成。下表是参考实现按步骤逐步替换起始代码时，契约测试（共 258 条）累计通过的条数。

| 步骤 | 要实现的文件 | 累计通过 | 这一步新通过的用例 |
| --- | --- | --- | --- |
| 起始代码 | — | 33 | 已提供的部分：就绪检查、未知路径 404、配置不合法时启动失败、笔记列表的 `limit` 检查、请求体不是 JSON 对象、SIGINT 退出；跨域「不放行」的两条反向用例 |
| 1 存储 | `db/migrations.ts`、`store/*.ts` | 39 | 不存在的任务、会话、笔记返回 404 |
| 2 发起任务 | `services/create-run.ts` | 56 | 发起任务、请求校验、会话与 `session_busy` |
| 3 事件流 | `events/event-bus.ts`、`events/run-events.ts`、`routes/events.ts` | 59 | 事件流响应头、`retry`、心跳 |
| 4 执行器 | `runner/executor.ts`、`runner/recovery.ts` | 104 | 普通回复的事件顺序、同一会话并发发起、模型出错、发给模型的请求、解析模型的流、退出与重启 |
| 5 工具与确认 | `runner/tool-call.ts`、`services/approve-tool-call.ts` | 188 | 自动工具、计算结果、人工确认、笔记保存、工具失败、多个工具调用、同时执行 |
| 6 取消 | `services/cancel-run.ts` | 202 | 取消的各种时机 |
| 7 续传 | `http/cursor.ts` | 222 | 游标、204、断线重连不重不漏 |
| 8 鉴权与幂等 | `http/auth.ts`、`http/cors.ts`、`services/idempotency.ts` | 258 | 401、归属隔离、幂等键、跨域放行 |

用例名以「第 N 步」开头，做完第 N 步时，名字属于第 1～N 步的用例全部通过。反过来不一定：起始代码就通过的 33 条里，有 15 条名字属于后面的步骤：笔记列表的 `limit` 检查（第 1 步，7 条）、请求体格式检查（第 2 步，4 条）由已提供的路由和读取请求体代码完成；SIGINT 退出、拒绝目标不存在的符号链接（第 4 步，2 条）由已提供的 `main.ts`、`db/instance-lock.ts` 完成；跨域的两条只检查「不该放行时不放行」，起始代码什么都不放行，自然成立。

每个文件开头的注释说明了这一步要做什么。函数签名已经定好，其他模块按这些签名调用它们，实现时不要改签名。

有几个文件在轮到它们之前先返回固定值，让前面的步骤能单独验证：`runner/executor.ts`、`runner/recovery.ts` 什么都不做（任务一直是 queued），`http/cursor.ts` 总是从头推送，`http/auth.ts` 把所有请求当作同一个调用方，`http/cors.ts` 不放行跨域，`services/idempotency.ts` 忽略幂等键。轮到它们时替换成真正的实现。
