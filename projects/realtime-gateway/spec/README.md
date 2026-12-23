# 实时网关规格（第 1 版）

实时网关是工作台的实时入口：对下用一条 WebSocket 连接服务一个客户端的多个订阅，对上用 SSE 连 Agent 服务（`projects/agent-core/spec`，下称「上游」）。第 5 阶段的工作台、第 8 阶段的桌面端都按这份规格接入。契约测试（`../contract-tests`）只通过 HTTP、WebSocket 和进程信号检查这里写的行为，不关心实现用什么语言和库。

| 文件                                        | 内容                                       |
| ------------------------------------------- | ------------------------------------------ |
| `schemas/client-message.schema.json`        | 客户端发给网关的消息                       |
| `schemas/server-message.schema.json`        | 网关发给客户端的消息                       |
| `schemas/ticket-response.schema.json`       | `POST /v1/tickets` 的响应                  |
| `schemas/error-response.schema.json`        | HTTP 错误响应                              |
| `schemas/realtime-gateway-json.schema.json` | 每个实现根目录下的 `realtime-gateway.json` |

本文中「必须」是实现必须满足的要求，能从外部观察到的由契约测试检查；「应当」是建议。

## 1. 整体模型

- **主题（topic）**：可以订阅的事件来源，两种：
  - `run:<任务 id>`：一个任务的事件，内容和序号原样来自上游的事件流（上游规格第 6 节）。
  - `session:<会话 id>`：一个会话的通知。上游没有会话级的事件流，这个主题由网关生成，见 [6. 会话主题](#6-会话主题)。
- **订阅（subscription）**：客户端在一条连接上对一个主题的订阅，用客户端自己起的编号 `id` 区分。一条连接可以有多个订阅，同一主题也可以订阅多次（编号不同）。
- **序号（seq）**：每个主题内从 1 开始连续递增。客户端记住每个订阅最后收到的序号，断线、重新订阅时带上它（`last_seq`），网关只发更大的序号，不重不漏。
- **上游连接**：网关为订阅任务主题而开的 SSE 请求。同一个实例里，同一个密钥订阅同一个任务只开一条，见 [5. 任务主题](#5-任务主题)。

网关不保存任何持久数据。任务事件的唯一来源是上游，补发、续传都回到上游按序号取；Redis 只在多个实例之间转发会话通知和存放票据，见 [8. 多实例](#8-多实例)。

时间是 UTC 的 ISO 8601 字符串，以 `Z` 结尾。

## 2. 启动与配置

| 变量                     | 默认值                  | 说明                                                                      |
| ------------------------ | ----------------------- | ------------------------------------------------------------------------- |
| `HOST`                   | `127.0.0.1`             | 监听地址                                                                  |
| `PORT`                   | `4030`                  | 监听端口                                                                  |
| `API_KEYS`               | 无，必填                | 逗号分隔的密钥，与上游的 `API_KEYS` 相同                                  |
| `UPSTREAM_URL`           | `http://127.0.0.1:4020` | 上游地址，不带 `/v1`                                                      |
| `ALLOWED_ORIGINS`        | 空                      | 逗号分隔的来源白名单，见 [3.3](#33-握手检查)                              |
| `REDIS_URL`              | 空                      | 空表示单实例；地址原样交给 Redis 客户端，可能带密码和库号                 |
| `REDIS_PREFIX`           | `gw:`                   | Redis 键和频道名的前缀                                                    |
| `TICKET_TTL_MS`          | `30000`                 | 票据有效期                                                                |
| `HEARTBEAT_MS`           | `15000`                 | 向客户端发 ping 帧的间隔                                                  |
| `UPSTREAM_IDLE_MS`       | `5000`                  | 任务没有订阅后，上游连接再保留多久；`0` 表示立即断开                      |
| `UPSTREAM_RETRY_MS`      | `500`                   | 上游断线后第一次重连前的等待，之后每次翻倍                                |
| `UPSTREAM_MAX_RETRIES`   | `5`                     | 上游连续失败多少次后放弃                                                  |
| `UPSTREAM_TIMEOUT_MS`    | `10000`                 | 请求上游的超时：普通请求到读完响应，事件流到收到响应头                    |
| `RUN_BUFFER_SIZE`        | `1000`                  | 每个任务在网关里缓存最近多少个事件，也是慢客户端最多能落后多少个事件      |
| `MAX_CONNECTIONS` | `1000` | 最多同时有多少条 WebSocket 连接，见 [3.3](#33-握手检查) |
| `MAX_SUBSCRIPTIONS`      | `100`                   | 每条连接最多同时有多少个订阅                                              |
| `MAX_MESSAGES_PER_SECOND` | `200` | 每条连接每秒最多发来多少条消息，见 [4.5](#45-消息频率) |
| `MAX_BUFFERED_BYTES`     | `1048576`               | 每条连接待发送数据超过多少字节就暂停发事件、停止读取它，见 [7. 慢客户端](#7-慢客户端) |
| `SLOW_CLIENT_TIMEOUT_MS` | `10000`                 | 暂停之后，积压多久还没写出去就断开                                    |
| `CLOSE_TIMEOUT_MS`       | `5000`                  | 发出关闭帧后等客户端回应的时间，过了就直接断开                            |
| `PRESENCE_TTL_MS`        | `30000`                 | 其他实例报来的在线人数多久没更新就作废，见 [8.3](#83-在线人数)            |

- `API_KEYS`、`ALLOWED_ORIGINS` 按逗号切分后去掉每一项首尾的空白，忽略空项。
- 时间和数量都必须是十进制整数：`UPSTREAM_IDLE_MS` 可以为 0，其余必须大于 0；`PORT` 不能超过 65535，其余不能超过 2147483647。`UPSTREAM_URL` 必须是 `http` 或 `https` 地址。
- 格式不对、超出范围或 `API_KEYS` 为空时启动失败，退出码非 0，并说明是哪个变量。
- 变量设成空字符串时按没设处理。`HOST` 尤其要注意：有的运行时把空的监听地址当成「所有网卡」。
- 请求上游不能受 `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY` 影响：请求带着用户的密钥，而这些变量通常是给别的程序设的。Node 的 `fetch` 默认就不读它们，`NODE_USE_ENV_PROXY=1` 或 `--use-env-proxy` 会改变这一点，部署时不要设。
- `REDIS_URL` 配了但 Redis 连不上时照常启动，在后台重连。

默认值的理由：

- `TICKET_TTL_MS` 30 秒：票据从换取到发起连接通常不到 1 秒，30 秒够慢速网络再重试一次握手；票据被写进日志、被别人看到时多半已经用过或过期。
- `HEARTBEAT_MS` 15 秒：和 1.5 的客户端心跳一致；常见反向代理默认 60 秒没有数据就断开连接（如 nginx 的 [`proxy_read_timeout`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)），15 秒一次能保住连接，坏掉的连接最迟 30 秒被发现。发出 ping 帧之后收到 pong 或任何别的消息，都说明客户端还在。
- `UPSTREAM_IDLE_MS` 5 秒：页面刷新、客户端按 `resync_required` 重新订阅，都会在几秒内回来，保留连接省去一次上游重连和补发。
- `MAX_BUFFERED_BYTES` 1 MiB：正常的事件（几十到几百字节）积压到这个量已经是几千个，客户端明显读不动了；每条慢连接在网关进程里占用的发送缓冲也就大致限制在这个量（另加一个事件的大小，和停止读取前已经收下的几条消息的回复）。
- `MAX_CONNECTIONS` 1000：最坏情况下每条连接都积压到 1 MiB，合计约 1 GB。内存更小的机器要相应调低它或 `MAX_BUFFERED_BYTES`。
- `MAX_MESSAGES_PER_SECOND` 200：重连后一次订阅满 `MAX_SUBSCRIPTIONS`（100）个主题也只用一半，正常使用碰不到；每个订阅都可能让网关请求一次上游，不限制的话一条连接就能给上游制造大量请求。
- `RUN_BUFFER_SIZE` 1000：缓存越大，重新订阅时能直接从缓存补发的越多，慢客户端也能落后得更多才被要求重新订阅；代价是每个任务多占内存。超出缓存的部分回上游取，不会丢，只是多一次请求。

每个实现在根目录放一个 `realtime-gateway.json`（格式见 `schemas/realtime-gateway-json.schema.json`）：

```json
{ "name": "node", "start": ["node", "src/main.ts"], "cwd": ".", "readyPath": "/healthz" }
```

`start` 不经过 shell 执行，启动的进程必须直接接收 SIGTERM、SIGINT。`readyPath` 返回 200 后才算就绪。

### 退出

收到 SIGTERM 或 SIGINT 时：

1. 不再接受新的 HTTP 请求和 WebSocket 握手；
2. 给每条 WebSocket 连接发关闭帧，关闭码 `1001`；`CLOSE_TIMEOUT_MS` 内没完成关闭握手的直接断开；
3. 断开所有上游连接和 Redis；
4. 以退出码 0 退出。`CLOSE_TIMEOUT_MS` 加 2 秒后还没完成，记一条错误日志，以退出码 1 强制退出。

## 3. 鉴权

### 3.1 HTTP 接口

| 方法与路径         | 说明                                                         |
| ------------------ | ------------------------------------------------------------ |
| `GET /healthz`     | 就绪检查，200 `{"status":"ok"}`，不需要鉴权                  |
| `GET /metrics`     | 指标，Prometheus 文本格式，不需要鉴权，见 [9. 指标](#9-指标) |
| `POST /v1/tickets` | 换取票据                                                     |
| `POST /v1/runs`    | 发起任务，转发给上游，见 [6.2](#62-经网关发起任务)           |
| `GET /v1/ws`       | WebSocket 握手                                               |

- `/v1/` 下的 HTTP 接口（握手除外）都要带 `Authorization: Bearer <密钥>`，规则与上游相同：方案名不区分大小写，和密钥之间至少一个空格；缺少、格式不对或不在 `API_KEYS` 里返回 401 `unauthorized`，带响应头 `WWW-Authenticate: Bearer`。
- 不存在的路径、不支持的方法返回 404 `not_found`。
- 路径逐字匹配，不做规整、不重定向：`/healthz/`、`//healthz`、`/x/../healthz`、`/%68ealthz` 都不是 `/healthz`，返回 404。前面的反向代理按路径放行或拦截时，两边看到的必须是同一个路径。`//` 这类不能当作地址解析的请求目标同样返回 404，不能影响网关继续服务。

不需要鉴权就能占用的资源也有上限：TCP 连接总数最多是 `MAX_CONNECTIONS` 的 2 倍（余下的留给换票据、就绪检查这些短请求），超过的连接一建立就关闭；应当在 10 秒左右内收完请求头、30 秒左右内收完整个请求，否则断开。
- 错误响应统一为 `{ "error": { "code", "message" } }`（`schemas/error-response.schema.json`）。

网关用调用方自己的密钥访问上游：任务和会话的归属由上游判断，网关不另存归属关系。

### 3.2 票据

浏览器的 `WebSocket` 构造函数只能给地址和子协议，不能带 `Authorization` 请求头（[WebSockets 标准](https://websockets.spec.whatwg.org/#dom-websocket-websocket)）；密钥放进地址又会被写进访问日志。所以先用密钥换一张一次性的短期票据，再把票据放进握手地址：

```text
POST /v1/tickets            Authorization: Bearer <密钥>
→ 201 {"ticket":"tkt_…","expires_at":"2026-01-01T08:00:30.000Z"}

GET /v1/ws?ticket=tkt_…     （WebSocket 握手）
```

- 票据是 `tkt_` 加 32 字节随机数的 base64url 编码（共 47 个字符），每次都不同。请求体忽略。
- 服务端只保存票据的 SHA-256 和它对应密钥的 SHA-256，不保存票据和密钥原文。
- 票据在 `expires_at` 之后作废，只能成功握手一次：取出和删除是一个原子操作，同一张票据同时发起两次握手也只有一次成功。
- 握手被拒绝时不消耗票据（见 3.3 的顺序）。
- 配了 `REDIS_URL` 时票据存在 Redis，任何实例换的票据在任何实例都能用；Redis 不可用时换票据返回 503 `service_unavailable`，握手同样返回 503。没配时存在本实例内存里。
- 实现不能把握手地址的查询参数写进日志。

### 3.3 握手检查

握手请求按以下顺序检查，命中即返回 HTTP 响应（带 JSON 错误体）并结束，不升级为 WebSocket：

1. 路径不是 `/v1/ws`（逐字比较，见 3.1）：404 `not_found`。
2. 请求带 `Origin` 头，且它不在 `ALLOWED_ORIGINS` 里：403 `forbidden_origin`。
3. 网关正在退出，或 WebSocket 连接数已经到 `MAX_CONNECTIONS`：503 `service_unavailable`。
4. 票据缺失、不存在、已过期或已用过：401 `invalid_ticket`；票据存储不可用：503 `service_unavailable`。
5. 通过：消耗票据，升级为 WebSocket，这条连接以票据对应的密钥身份访问上游。

返回拒绝的响应后，网关必须自己关闭这条连接，不等客户端先关。

网关不限制单个密钥的连接数和票据数，一个密钥可以占满 `MAX_CONNECTIONS`。需要按用户或来源地址限制时，由网关前面的入口承担。

来源检查（防跨站 WebSocket 劫持，[OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html#origin-header-validation)）：

- 浏览器发起的握手一定带 `Origin`，值是页面的来源（`scheme://host[:port]`）。网关按白名单逐字比较，不做前缀或子串匹配。
- 不带 `Origin` 的握手来自非浏览器客户端（桌面端、命令行、其他服务），不在跨站劫持的范围内，放行，由票据把关。
- `ALLOWED_ORIGINS` 为空时，所有带 `Origin` 的握手都被拒绝。

## 4. 消息

连接建立后，双方只发文本帧，每帧一个 JSON 对象，`type` 区分种类。收到二进制帧按格式错误处理。单条消息上限 64 KiB（65536 字节），超过时网关以关闭码 `1009` 断开连接。双方都必须忽略不认识的字段。

### 4.1 客户端发

| `type`        | 字段                              | 说明                      |
| ------------- | --------------------------------- | ------------------------- |
| `subscribe`   | `id`、`topic`、`last_seq`（可选） | 订阅一个主题              |
| `unsubscribe` | `id`                              | 退订                      |
| `ping`        | 无                                | 应用层心跳，网关回 `pong` |

- `id`：1～64 个字符，只含字母、数字、`_`、`-`。
- `topic`：`run:<id>` 或 `session:<id>`，`<id>` 为 1～128 个字母、数字、`_`、`-`。
- `last_seq`：不小于 0 的整数，不超过 2<sup>53</sup>−1，默认 0。

### 4.2 网关发

| `type`            | 字段                               | 说明                                         |
| ----------------- | ---------------------------------- | -------------------------------------------- |
| `subscribed`      | `id`、`topic`、`last_seq`          | 订阅已建立，将发送序号大于 `last_seq` 的事件 |
| `event`           | `id`、`seq`、`event`、`at`、`data` | 一个事件                                     |
| `presence`        | `id`、`count`                      | 会话的在线人数，只发给会话主题的订阅         |
| `unsubscribed`    | `id`、`reason`、`last_seq`         | 订阅结束                                     |
| `resync_required` | `id`、`last_seq`                   | 因为积压被结束，按 `last_seq` 重新订阅       |
| `error`           | `id`（可选）、`code`、`message`    | 出错                                         |
| `pong`            | 无                                 | 回应 `ping`                                  |

- `subscribed.last_seq` 原样等于订阅时的 `last_seq`（没带时为 0），是这个订阅的起点。
- `event`：`seq` 是主题内的序号；`event` 是事件类型；`at`、`data` 是事件的时间和载荷。任务主题的这四项原样取自上游事件信封的 `seq`、`type`、`at`、`data`。
- `unsubscribed.reason`：`client`（客户端退订）、`ended`（任务已结束，只有任务主题会出现）、`upstream_unavailable`（上游重连失败，见 5.3）。`last_seq` 是这个订阅最后发出的序号，没发过时等于起点。
- `resync_required` 见 [7. 慢客户端](#7-慢客户端)。

**一个订阅的消息顺序。** 先是 `subscribed`；之后是序号连续、递增的 `event`，第一个的序号是 `last_seq + 1`；会话主题的 `presence` 可以夹在中间；最后至多一条结束消息（`unsubscribed` 或 `resync_required`），之后这个编号不再有任何消息，客户端可以重新使用它。建立失败时只有一条带 `id` 的 `error`，没有 `subscribed`，编号也立即可以再用；还在建立中就被退订的，只有一条 `unsubscribed`（`client`），也没有 `subscribed`。不同订阅之间的消息没有先后约定。

### 4.3 错误码

带 `id` 的 `error` 表示那个订阅或退订没有成功；不影响连接和其他订阅。

| code                     | 场景                                                                            |
| ------------------------ | ------------------------------------------------------------------------------- |
| `invalid_message`        | 不是 JSON 对象、二进制帧、`type` 缺失或不认识、字段缺失或不合法（`topic` 除外） |
| `invalid_topic`          | `topic` 不是字符串或不符合 4.1 的格式                                           |
| `duplicate_subscription` | 这条连接上已经有这个编号的订阅（包括还在建立中的）                              |
| `unknown_subscription`   | 退订的编号不存在                                                                |
| `too_many_subscriptions` | 已有 `MAX_SUBSCRIPTIONS` 个订阅                                                 |
| `not_found`              | 上游返回 404：任务或会话不存在，或属于其他密钥                                  |
| `invalid_cursor`         | `last_seq` 超过主题当前的最后序号                                               |
| `upstream_unavailable`   | 上游连不上、超时，或返回了 404、400 以外的错误                                  |

消息能解析出字符串类型的 `id` 时，`error` 带上这个 `id`。检查顺序：`invalid_message` / `invalid_topic` → `duplicate_subscription` → `too_many_subscriptions` → 访问上游。

### 4.4 关闭码

| 关闭码 | 谁发   | 场景                                                 |
| ------ | ------ | ---------------------------------------------------- |
| `1000` | 客户端 | 正常关闭                                             |
| `1001` | 网关   | 网关退出                                             |
| `1009` | 网关   | 消息超过 64 KiB                                      |
| `4008` | 网关   | 慢客户端：积压超过上限后迟迟降不下来                 |
| `4029` | 网关   | 消息太频繁，见 [4.5](#45-消息频率) |
| `1006` | 无     | 连接没有经过关闭握手就断了（心跳超时、关闭握手超时） |

`1000`～`2999` 由标准和 IANA 分配（[RFC 6455 第 7.4.2 节](https://datatracker.ietf.org/doc/html/rfc6455#section-7.4.2)，[IANA 登记表](https://www.iana.org/assignments/websocket/websocket.xhtml#close-code-number)），`4000`～`4999` 留给应用自用。`4008` 和 `4029` 是本规格自定的：收到 `4008` 时应当减少订阅或换更快的网络再连；收到 `4029` 说明客户端自己发得太多，应当等一会儿再连，不能立即重连。`1006` 只出现在客户端的 close 事件里，不会出现在关闭帧中。

### 4.5 消息频率

- 每条连接平均每秒最多发来 `MAX_MESSAGES_PER_SECOND` 条消息，允许短时间内一次用完一秒的量。WebSocket 协议的 ping 帧也计入；格式不对的消息同样计入。
- 超过时以关闭码 `4029` 关闭连接，之后收到的消息不再处理。
- 实现对协议层的 ping 帧可以有更严的限制，并在超过时直接断开（客户端看到 `1006`）。

## 5. 任务主题

### 5.1 转发与共享

- 订阅 `run:<R>` 时，网关以这条连接的密钥请求上游 `GET /v1/runs/R/events`，带 `Last-Event-ID: <last_seq>`。上游返回：
  - 200：发 `subscribed`，之后转发事件；
  - 204（任务已结束、游标到头）：发 `subscribed`，紧接 `unsubscribed`（`ended`）；
  - 404：`error` `not_found`；400：`error` `invalid_cursor`；其他：`error` `upstream_unavailable`。
- **共享。** 同一个实例里，同一个密钥对同一个任务的所有订阅（不论在几条连接上）只用一条上游连接。不同密钥各自连接上游，不共用：共用的话，没有权限的密钥会跳过上游的归属检查读到别人的事件。
- **释放。** 一个任务的最后一个订阅结束后，上游连接再保留 `UPSTREAM_IDLE_MS`；期间有新的订阅就继续用它，否则断开。`UPSTREAM_IDLE_MS` 为 0 时立即断开。正在断开（或已决定断开）的上游连接不能再接新的订阅，新订阅要另开一条。
- **结束。** 转发终态事件（`run.completed`、`run.failed`、`run.cancelled`）后，给这个任务的每个订阅发 `unsubscribed`（`ended`）。

### 5.2 缓存与续传

- 网关为每条上游连接缓存最近 `RUN_BUFFER_SIZE` 个事件。
- 新订阅的 `last_seq` 落在缓存范围内（不早于缓存里第一个事件的前一个序号、不晚于最后一个）时，直接从缓存补发，再接实时事件，不另请求上游。
- 比缓存还早，或比网关已收到的最后序号还新：另向上游请求一次 `Last-Event-ID: <last_seq>` 的事件流，按序号补发，补到和缓存接上后断开这次请求、改接实时事件。上游返回 400 时 `error` `invalid_cursor`。
- 补发和实时事件衔接处按序号去重：同一个订阅不会收到重复或跳号的事件。补发途中任务继续写入的事件、任务在补发途中结束时的终态事件也一样：补到的位置和缓存还接不上时，不能改接实时事件。

### 5.3 上游出问题时

- **断线。** 上游事件流在终态事件之前结束或出错：等待 `UPSTREAM_RETRY_MS × 2^(n−1)` 毫秒（`n` 是连续失败次数，从 1 开始；实现可以在它的一半到全部之间随机取，把同时重连的请求错开）后带 `Last-Event-ID: <已收到的最后序号>` 重连。收到 200 时失败次数清零。连续失败超过 `UPSTREAM_MAX_RETRIES` 次时，给每个订阅发 `unsubscribed`（`upstream_unavailable`）。
- **重复。** 序号不大于已收到最后序号的事件丢弃。
- **缺口。** 收到的序号比已收到的最后序号大 1 以上：说明中间有事件没推过来。丢弃这个事件、断开这次连接，立即带 `Last-Event-ID: <已收到的最后序号>` 重连，由上游补发。
- 重连期间来的新订阅：从缓存补发，等重连成功后接实时事件，不另开上游连接。
- 客户端看到的始终是连续的序号，感知不到上游断线。

## 6. 会话主题

上游只有任务级的事件流。会话主题由网关生成，告诉同一会话的各个客户端「会话里多了一个任务」，客户端再订阅那个任务。

### 6.1 事件和序号

- 只有一种事件 `run.created`，`data` 为 `{ "run_id", "input" }`，`at` 是任务第一条 `user` 消息的 `created_at`。
- **序号是这个任务在会话里的位置。** 上游的会话消息（`GET /v1/sessions/{id}/messages`）按写入顺序返回，每个任务写入恰好一条 `user` 消息，带 `run_id`。第 n 条 `user` 消息对应序号 n。序号由上游的数据决定，任何实例、任何时候都算得出同样的结果，所以丢了能回上游补。
- 同一会话同一时间只有一个未结束的任务（上游规格），任务的创建在会话内天然有先后，不会出现两个实例给出相同序号的不同任务。

### 6.2 经网关发起任务

`POST /v1/runs` 把请求原样转给上游 `POST /v1/runs`：

- 先检查密钥，再读请求体：密钥缺少或不对时直接返回 401，不等请求体传完，也不把它读进内存。
- 转发请求体（不超过 1 MiB，超过返回 413 `payload_too_large`）和 `Authorization`、`Content-Type`、`Idempotency-Key` 三个请求头。
- 上游的状态码和响应体原样返回；连不上、超时（包括响应发到一半停住）返回 502 `upstream_unavailable`。
- 上游返回 201 时，网关先把响应转给客户端，再读取这个会话的消息算出序号，通知订阅了这个会话的客户端（本实例直接发，多实例经 Redis，见第 8 节）。返回 200（幂等重放）时不通知。通知失败只记日志：任务已经建好，不能让发起的人多等，也不能把它报成失败。

直接在上游发起的任务，网关不知道它的存在。它会在下一次补齐时出现：下一个经网关发起的任务造成序号缺口、Redis 重连、或客户端重新订阅。

### 6.3 订阅与续传

- 订阅 `session:<S>` 时，网关以这条连接的密钥读取上游会话消息：404 `error` `not_found`；其他失败 `error` `upstream_unavailable`；`last_seq` 大于会话里的任务数时 `error` `invalid_cursor`。
- 成功时发 `subscribed`，补发序号大于 `last_seq` 的 `run.created`，然后发 `presence`，之后接实时通知。
- 网关必须先开始接收这个会话的实时通知，再读取上游消息，两边按序号合并去重；反过来做，读取期间发起的任务会漏掉。
- 收到的通知序号比已知的最后序号大 1 以上时，回上游读取会话消息，补齐缺的部分再按顺序发出。

### 6.4 在线人数

- `presence.count` 是此刻订阅着这个会话的连接数（所有实例合计，同一条连接订阅多次算一次），包括收消息的这条连接自己。
- 每个会话主题的订阅在 `subscribed` 和补发之后收到一次 `presence`；之后人数变化时，所有订阅这个会话的订阅各收到一次新的 `presence`。

## 7. 慢客户端

网关写给连接的数据先进入发送缓冲。客户端读得慢，操作系统的套接字缓冲区写满后，数据就堆在网关进程里（Node 的 `ws` 库里是 `bufferedAmount`）。不加限制，一个慢客户端能吃掉网关的内存。

- **暂停。** 每发一个 `event` 前看这条连接的待发送量：超过 `MAX_BUFFERED_BYTES` 就暂停给这条连接发事件，事件留在任务的缓存里；已经交出去的数据都写进操作系统的缓冲区之后，再从每个订阅停下的地方接着发。`presence` 也暂停，恢复时每个订阅只补发最新的人数。
- **停止读取。** 控制消息也计入待发送量。`error`、`pong`、`subscribed` 这些是对客户端消息的回应，不能丢，所以改为不再读取这条连接发来的消息，恢复发送时再继续读。只发不读的客户端，数据会堆在它自己那一侧，不会堆在网关里。停止读取期间收不到客户端的 pong 帧，心跳不能因此断开它，由下面的计时处理。
- **重新订阅。** 暂停期间一个订阅落后太多，它要发的下一个事件已经被挤出缓存（任务主题只缓存最近 `RUN_BUFFER_SIZE` 个事件）：给这个订阅发 `resync_required`，`last_seq` 为它最后发出的序号，这个订阅随即结束。客户端按 `last_seq` 重新订阅即可补齐，不需要换连接。会话主题的通知网关全部留着，不会出现这种情况。
- **补发同样受上限约束。** 从缓存补发、另开请求从上游补发，都按上面的规则暂停和继续；重新订阅的客户端不会因为一次补发的量太大，又被要求重新订阅。
- **断开。** 停止读取后 `SLOW_CLIENT_TIMEOUT_MS` 内积压一直没写出去：以关闭码 `4008` 关闭连接；`CLOSE_TIMEOUT_MS` 内关闭握手没完成就直接断开（客户端看到 `1006`）。
- 处理一个慢客户端不能耽误同一任务的其他订阅：其他订阅照常、及时收到全部事件。

关闭帧排在积压的数据之后，完全不读的客户端永远收不到它，所以要有关闭握手的超时兜底。

## 8. 多实例

配了 `REDIS_URL` 时，几个实例共用一个 Redis；没配时网关是单实例，以下功能在本实例内照常工作。

### 8.1 Redis 的用途

| 用途     | 做法                                                                                    |
| -------- | --------------------------------------------------------------------------------------- |
| 票据     | 键 `<前缀>ticket:<票据的 SHA-256>`，`SET … PX <有效期>` 写入，`GETDEL` 原子地取出并删除 |
| 会话通知 | 频道 `<前缀>session:<会话 id>`，消息见 8.2                                              |

- 键和频道名都带 `REDIS_PREFIX`。发布订阅的频道不受 Redis 编号库的隔离（[Redis 文档](https://redis.io/docs/latest/develop/pubsub/#database--scoping)），前缀不同的两组网关共用一个 Redis 时互不干扰。
- 任务事件不经过 Redis：每个实例各自连上游。任务事件在上游有完整、有序、可按序号重取的来源，经 Redis 转一手反而会丢（见 8.4）。

### 8.2 频道消息

频道消息是 JSON 文本：

```json
{"kind":"run.created","session_id":"ses_…","seq":3,"run_id":"run_…","input":"…","at":"…"}
{"kind":"presence","session_id":"ses_…","instance":"<实例编号>","count":2}
```

- `instance` 是实例启动时生成的随机编号。
- 经本实例发起的任务：先发给本实例的订阅，再发布到频道。实例也会从频道收到自己发布的消息，按序号去重。

### 8.3 在线人数

- 每个实例在本实例的人数变化时发布 `presence`；本实例还有人订阅的会话，每 `PRESENCE_TTL_MS / 3` 毫秒再发布一次。
- 收到一个还没记录过的实例的 `presence` 时，立即发布一次自己的人数，新加入的实例不用等下一个周期。
- 某个实例的记录超过 `PRESENCE_TTL_MS` 没有更新就作废：实例崩溃后它的人数会自动消失。

### 8.4 发布订阅丢消息时

Redis 的发布订阅是「至多一次」投递：订阅方断线期间发布的消息不会保存，重连后也收不到（[Redis 文档](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics)）。网关因此不把 Redis 当作事件的来源，只当作「有新东西了」的提醒：

- 收到的通知序号跳了号：回上游按序号补齐（6.3）。
- 和 Redis 的连接恢复后：对本实例订阅着的每个会话回上游读取一次消息，补发断线期间漏掉的通知。
- Redis 不可用期间：任务主题不受影响；经本实例发起的任务照常通知本实例的订阅；换票据和握手返回 503。

## 9. 指标

`GET /metrics` 返回 Prometheus 文本格式（`Content-Type: text/plain; version=0.0.4; charset=utf-8`），至少包含：

| 指标                                 | 类型    | 含义                                            |
| ------------------------------------ | ------- | ----------------------------------------------- |
| `gateway_connections`                | gauge   | 当前 WebSocket 连接数                           |
| `gateway_subscriptions`              | gauge   | 当前订阅数，含建立中的                          |
| `gateway_upstream_streams`           | gauge   | 当前打开的上游事件流请求数，含补发用的          |
| `gateway_resync_total`               | counter | 发出的 `resync_required` 总数                   |
| `gateway_slow_consumer_closes_total` | counter | 因为慢客户端发出 `4008` 关闭的总数              |
| `gateway_redis_connected`            | gauge   | Redis 是否连着，1 或 0；没配 `REDIS_URL` 时为 0 |

指标不带用户、任务、会话编号这类标签。

## 10. 验证实现

```bash
node projects/realtime-gateway/contract-tests/src/cli.ts --target <实现目录>
```

契约测试读取 `<实现目录>/realtime-gateway.json` 启动被测网关，在测试进程里启动假的 Agent 服务作为上游，多实例的用例用临时的 Redis。所有用例通过即符合本规格中能从外部观察到的部分。
