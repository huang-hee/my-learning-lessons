# Stage 12 Java 企业连接器

工作台经 Rust Edge 和 Node BFF 调用企业连接器。连接器使用 OAuth 2 的 `client_credentials` 向本机模拟的「华东审批中心」申请短期令牌，提交模拟审批，再通过 Edge 把回执投递给工作台。工作台身份由 BFF 传入，企业客户端凭据和令牌保存在 Java 服务内。

## 启动

从仓库根目录运行 `node projects/stage12/dev.mjs`，启动脚本会一起启动连接器和接收端。单独运行需要 JDK 21、Maven，以及一个接受签名 Webhook 的本地接收端。

```sh
cd projects/stage12/enterprise
mvn -B -q -DskipTests package
PORT=9915 DB_PATH=/tmp/stage12-enterprise.sqlite \
  ENTERPRISE_INTERNAL_TOKEN="$demo_internal_token" \
  ENTERPRISE_WEBHOOK_URL=http://127.0.0.1:8787/v1/webhooks/enterprise \
  ENTERPRISE_WEBHOOK_SECRET="$demo_webhook_secret" \
  java -jar target/enterprise.jar
```

启动前为示例中的两个 shell 变量设置本地凭据，将 URL 端口换成接收端端口。接收端的策略边车使用同一个 Webhook 密钥。Java 仅监听 `127.0.0.1`。`DB_PATH` 指向连接器数据库，旁边的 `<数据库文件名>.external.sqlite` 保存模拟企业系统自己的审批记录。重启时复用这两份文件。

## 内部接口

`GET /healthz` 可直接查询。其余请求携带 `x-enterprise-token` 与无填充 Base64URL 编码的 `x-edge-context`，后者包含 Edge 已验证的租户、主体、权限和请求号。BFF 校验用户所属的工作区，Java 按租户、主体、工作区读写连接和回执。

| 请求 | 输入 | 结果 |
| --- | --- | --- |
| `GET /v1/enterprise?workspaceId=…` | 工作区 ID | `{ connector, receipts }`，回执由新到旧 |
| `POST /v1/enterprise/connect` | `workspaceId` | `{ connector }`，重复连接保留首次连接时间 |
| `POST /v1/enterprise/receipts` | `workspaceId`、`runId`、`ticketId`、`title`、`decision`、`scenario` | `{ receipt }`，首次完成返回 201，同键同参重试返回 200 |
| `POST /v1/enterprise/receipts/{eventId}/replay` | `workspaceId`、当前死信的 `deliveryId` | `{ receipt }`，回执追加一轮投递 |

读取需要 `runs:read`，写入额外要求 `runs:write` 和 `Idempotency-Key`，重放还需要 `approvals:write`。命令键在同一租户与主体内绑定操作、工作区和参数。同键异参返回 409。真实工单通过非空 `runId` 绑定一个回执。示例工单使用 `runId: null`、`WO-1001` 和「上海住宿超标复核」，可用新键多次演示。模拟企业从 `INC-123` 分配审批号，示例客户号为 `CRM-042`。

## 投递与恢复

- 接收创建请求时先保存原请求号、追踪 ID、幂等键和工单归属。模拟企业使用同一个操作号去重。企业已经提交、Java 写库失败时，客户端使用原键与原参数重试即可取回原企业审批号。
- SQLite 在同一事务中保存企业回执和待发送记录。后台线程按到期时间发送带 HMAC-SHA256 签名的 Webhook。投递结果与下一次发送时间一起保存，每轮最多尝试三次。首发约在 0.5 秒后，失败后约等 1 秒、2 秒。工作台返回 3xx 或 4xx（408、429 除外）时重发也不会成功，直接进入死信。
- 重启继续发送已到期的投递。接收端收到请求后、Java 记录投递结果前进程中断时，该次尝试可能重新发送。每包使用新 nonce，接收端以事件 ID 去重业务变更。
- 手动重放仅接受当前死信，沿用原事件 ID，分配新的投递 ID，保留旧尝试及其 HTTP 状态。接收端按情景模拟恢复。工作台审批结果与消费审计由 BFF 写入自己的数据库。

```sh
mvn -B test
```
