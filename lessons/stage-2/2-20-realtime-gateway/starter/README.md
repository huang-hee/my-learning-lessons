# 2.20 实时网关起始代码

按 `projects/realtime-gateway/spec/README.md` 的规格实现实时网关。配置、日志、指标、HTTP 路由、上游客户端、消息解析和 `Subscription` 已经写好，网关能启动、`/healthz` 可用；还没实现的地方返回 501 或回一条 `error`，说明里写明属于第几步、改哪个文件。

```bash
pnpm lesson start 2.20   # 把起始代码复制到 workspace/2.20
pnpm lesson test 2.20    # 用契约测试判题
pnpm lesson demo 2.20    # 运行参考实现的示例页
```

## 分步实现

按顺序完成。下表是参考实现按步骤逐步替换起始代码时，契约测试（共 66 条）累计通过的条数。

| 步骤 | 要改的文件 | 累计通过 |
| --- | --- | --- |
| 起始代码 | — | 12 |
| 1 连接与鉴权 | `tickets.ts`、`handshake.ts`、`gateway.ts` | 21 |
| 2 订阅与退订 | `connection.ts`、`run-feed.ts`、`session-hub.ts` | 33 |
| 3 对接 Agent 服务 | `run-feed.ts`、`session-hub.ts` | 40 |
| 4 续传与补发 | `run-feed.ts`、`session-hub.ts` | 47 |
| 5 心跳与连接清理 | `heartbeat.ts`、`connection.ts`、`gateway.ts` | 53 |
| 6 慢客户端 | `connection.ts` | 60 |
| 7 多实例 | `tickets.ts`、`bus.ts`、`session-hub.ts` | 66 |

用例名以「第 N 步」开头，做完第 N 步时，名字属于第 1～N 步的用例全部通过。反过来不一定：起始代码就通过第 1 步「没带密钥或密钥不对时……返回 401」和第 3 步「经网关发起任务：原样返回上游的状态码和响应体」两条（检查密钥、转发请求的代码已经写好）；做完第 2 步时，第 4 步的「游标的边界」已经通过（每个订阅各自问上游，上游的 400、204 直接决定结果）；做完第 5 步时，第 7 步的「没有配置 REDIS_URL 时单实例照常工作」已经通过，它防的是第 7 步把单实例改坏。

每个文件开头的注释说明这个文件做什么，函数上方的注释说明这个函数要做到什么。对外的函数签名不要改，其他模块按这些签名调用它们；类里的私有字段和方法按需要自己加。
