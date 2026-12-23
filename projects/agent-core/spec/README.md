# Agent 服务核心规格（第 1 版）

这份规格是 Node、Python、Rust、Java 四个实现的唯一依据。契约测试（`../contract-tests`）只通过 HTTP 检查这里写的行为，不关心实现用什么语言、框架、数据库或并发模型。

| 文件                                  | 内容                                 |
| ------------------------------------- | ------------------------------------ |
| `openapi.yaml`                        | 接口、参数、状态码                   |
| `schemas/run.schema.json`             | 任务对象                             |
| `schemas/event.schema.json`           | 事件信封和每种事件的载荷             |
| `schemas/message.schema.json`         | 会话消息                             |
| `schemas/note.schema.json`            | 笔记                                 |
| `schemas/error-response.schema.json`  | 错误响应                             |
| `schemas/tools.schema.json`           | 内置工具的参数和结果                 |
| `schemas/common.schema.json`          | 时间、id、错误对象等公共定义         |
| `schemas/agent-core-json.schema.json` | 每个实现根目录下的 `agent-core.json` |

本文中「必须」是实现必须满足的要求，能观察到的都由契约测试检查：服务的响应和事件从 HTTP 观察，发给模型的请求（模型名、密钥、上下文、工具定义）从模拟模型的请求记录观察。观察不到的靠代码审查把关（如只保存密钥的哈希）；「应当」是建议，不强制。

## 1. 整体模型

- **会话（session）**：一串连续的对话。一个会话里同一时间只能有一个未结束的任务。
- **任务（run）**：用户的一次输入，以及服务为了回答它而做的全部事情：请求模型、调用工具、等待用户确认。
- **事件（event）**：任务执行中发生的每件事，按发生顺序编号（`seq` 从 1 开始连续递增），先持久化再推送。客户端靠事件流实时看到进展，断线后按序号续传。
- **消息（message）**：会话的对话记录，供下一次任务把上下文交给模型，也供客户端展示历史。
- **笔记（note）**：`save_note` 工具保存的内容，归属发起任务的密钥，不随会话变化。

时间一律是 UTC 的 ISO 8601 字符串，以 `Z` 结尾，如 `2025-01-01T08:00:00.000Z`。同一资源多次读取时，时间字段保持不变；资源本身发生变化时，`updated_at` 随之更新。

服务生成的 id 是带前缀的随机字符串：`run_`、`ses_`、`msg_`、`call_`、`note_`，前缀之后只用字母、数字、`_`、`-`。请求里传入的 id（路径里的 `run_id`、`call_id`、`session_id`、`note_id`，请求体里的 `session_id`）是普通字符串，服务不校验格式：格式不对和不存在一样，返回 404 `not_found`。

字符串长度一律按 **Unicode 码点**计算（一个汉字、一个表情都算 1）。不同语言的默认「长度」含义不同（UTF-16 码元、字节、码点），实现时要显式按码点计。

## 2. 启动与配置

实现从环境变量读取配置：

| 变量              | 默认值                     | 说明                                                              |
| ----------------- | -------------------------- | ----------------------------------------------------------------- |
| `HOST`            | `127.0.0.1`                | 监听地址；默认只监听本机，容器里运行时设为 `0.0.0.0`              |
| `PORT`            | `4020`                     | 监听端口                                                          |
| `API_KEYS`        | 无，必填                   | 逗号分隔的密钥列表，每个密钥是一个调用方；一个密钥都没有时启动失败 |
| `LLM_BASE_URL`    | `http://127.0.0.1:4010/v1` | 兼容 OpenAI Chat Completions 的模型服务地址，默认指向模拟模型服务 |
| `LLM_API_KEY`     | 空                         | 模型服务的密钥，非空时以 `Authorization: Bearer` 发送             |
| `LLM_MODEL`       | `mock`                     | 模型名                                                            |
| `DB_PATH`         | 实现自定                   | 数据文件位置；契约测试会为每个被测实例指定一个空目录里的路径      |
| `HEARTBEAT_MS`    | `15000`                    | 事件流心跳间隔（毫秒）                                            |
| `TOOL_TIMEOUT_MS` | `10000`                    | 单次工具执行超时（毫秒）                                          |
| `LLM_TIMEOUT_MS`  | `30000`                    | 单次模型请求超时（毫秒），从发出请求到读完整个流                  |
| `CORS_ORIGINS`    | 空                         | 逗号分隔的跨域来源白名单；空表示不允许跨域                        |

- `API_KEYS`、`CORS_ORIGINS` 按逗号切分后，每一项去掉首尾空白，忽略空项。
- `HEARTBEAT_MS`、`TOOL_TIMEOUT_MS`、`LLM_TIMEOUT_MS` 必须是只含数字 `0-9` 的正整数；`PORT` 必须是只含数字的 0～65535；`LLM_BASE_URL` 必须是 `http` 或 `https` 地址。格式不对时启动失败（退出码非 0），输出里要写明是哪个变量：配置错误在启动时暴露，不要等到第一次请求才失败。
- 请求模型时不使用环境里的代理变量（`HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`）。默认的模型服务在本机，请求进了代理就到不了；需要代理时，把 `LLM_BASE_URL` 指向代理后的地址。
- 就绪时 `DB_PATH` 指定的文件必须已经存在：契约测试据此确认实现确实用了这个位置。
- 同一个数据文件同时只允许一个实例使用；通过符号链接、相对路径指到同一个文件，也算同一个数据文件。`DB_PATH` 是目标不存在的符号链接时启动失败。第二个实例启动时发现数据文件已被占用，必须退出（退出码非 0）并说明原因，不能改动数据；第一个实例不受影响。锁要随进程存亡：进程被强制结束后，立即重启不能被残留的锁挡住。
- 启动顺序：先确认独占数据文件，再做 [7. 持久化与重启](#7-持久化与重启) 里的恢复；恢复必须在处理任何请求之前完成。恢复和开始监听谁先谁后不做规定。

每个实现在根目录放一个 `agent-core.json`（格式见 `schemas/agent-core-json.schema.json`）：

```json
{ "name": "node", "start": ["node", "src/main.ts"], "cwd": ".", "readyPath": "/healthz" }
```

- `start` 不经过 shell 执行，第一项是可执行文件。启动的进程必须就是服务进程本身，或能把 SIGTERM、SIGINT 转交给服务进程；不要用会吞掉信号的包装命令。Windows 上不经过 shell 不能直接运行 `.cmd`、`.bat`，第一项要写真正的可执行文件（如 `node`、`java`）。
- 服务必须在 `readyPath` 返回 200 之后才算就绪。

### 退出

收到 SIGTERM 或 SIGINT 时，服务必须：

1. 停止接收新请求；
2. 关闭所有事件流连接；
3. 以退出码 0 结束进程（契约测试等待 5 秒）。正常停机用非 0 退出码，进程管理工具会当成崩溃。

未结束的任务**不在退出时改状态**，下次启动时统一处理（见 [7. 持久化与重启](#7-持久化与重启)）。

## 3. 鉴权、归属与跨域

- 除 `GET /healthz` 和预检请求（`OPTIONS`）外，所有请求都必须带 `Authorization: Bearer <密钥>`。
- 认证方案名不区分大小写（`Bearer`、`bearer` 都可以），方案名和密钥之间至少一个空格。
- 缺少密钥、格式不对、密钥不在 `API_KEYS` 里：返回 401，错误码 `unauthorized`，并带响应头 `WWW-Authenticate: Bearer`。
- 任务、会话和笔记归属创建它的密钥。访问属于其他密钥的任务、会话、工具调用、笔记，必须返回 404 `not_found`，和真的不存在一样，不暴露它是否存在。
- 应当只保存密钥的哈希（如 SHA-256），不保存明文。

跨域（CORS）：

- 请求的 `Origin` 在 `CORS_ORIGINS` 白名单内时，响应必须带 `Access-Control-Allow-Origin: <该来源>` 和 `Vary: Origin`。
- 不在白名单内（或白名单为空）时，不返回任何 `Access-Control-Allow-*` 响应头，由浏览器拦截。
- 预检请求不需要鉴权，返回 204。来源在白名单内时还要带 `Access-Control-Allow-Methods: GET, POST, OPTIONS`，以及至少包含 `Authorization`、`Content-Type`、`Idempotency-Key`、`Last-Event-ID` 的 `Access-Control-Allow-Headers`；这几个名字要逐个写出，通配符 `*` 不代表 `Authorization`。
- 白名单的目的是限制哪些网站的前端脚本能调用服务、读到响应，所以放行时回写请求的那个来源，不用 `*`。

不存在的路径或不支持的方法返回 404 `not_found`；`/v1/` 下的路径先鉴权再判断，未带密钥时返回 401。路径逐字匹配，不做规整、不重定向：末尾多一个斜杠、中间多一个斜杠都是另一个路径，返回 404。`GET //` 这样不能当成地址解析的请求目标也返回 404，不能报 500。

## 4. 接口

完整的参数和响应见 `openapi.yaml`。错误响应统一为 `{ "error": { "code", "message", "details"? } }`。

请求体的共同规则：

- 按 UTF-8 的 JSON 解析，不看请求的 `Content-Type`：各语言的框架对它的默认处理不同，以解析结果为准。
- 超过 1 MiB（1048576 字节）、不是合法的 UTF-8，或任何字符串里有落单的代理项转义（如 `"\ud83d"`，不是合法的 Unicode 文字，存不进 UTF-8），都按请求体整体不对处理：400 `invalid_request`，`details.fields` 为 `["body"]`。
- 请求体过大时，客户端必须能收到这个 400：请求体还没读完就关闭连接，客户端看到的是连接被重置。发现超限后不再保存内容，但至少继续读掉 4 MiB 再放弃。

### 发起任务 `POST /v1/runs`

请求体 `{ "input": string, "session_id"?: string | null }`，其他字段忽略。

按以下顺序处理，命中即返回：

1. 请求体不是 JSON 对象，`input` 缺失、不是字符串、长度不在 1～8000，`session_id` 既不是字符串也不是 null，`Idempotency-Key` 请求头不是 1～255 个可见 ASCII 字符（`0x21`～`0x7E`）：400 `invalid_request`，`details.fields` 列出出错的字段名（请求头记为 `Idempotency-Key`；请求体整体不对时记为 `body`）。
2. 带了 `Idempotency-Key`，且同一密钥下已经用这个键创建过任务：
   - 请求内容（`input` 和 `session_id`）相同：返回 **200** 和那个任务的当前状态，不新建任务，也不受第 4 条限制。
   - 请求内容不同：409 `idempotency_conflict`。
3. 传了 `session_id`，但会话不存在或属于其他密钥：404 `not_found`。
4. 会话里已有未结束的任务（`queued`、`running`、`waiting_approval`）：409 `session_busy`。
5. 创建任务（状态 `queued`），没传 `session_id` 时同时新建会话；把 `input` 作为一条 `user` 消息写入会话；返回 **201** `{ "run": … }`，然后开始执行。201 返回的是创建那一刻的快照：`status` 为 `queued`，`steps`、`last_seq` 为 0。之后的进展通过查询或事件流获得。任务创建后必须在 **5 秒**内开始执行（离开 `queued`）；契约测试超过这个时间就判定执行器没有启动。

`Idempotency-Key` 只允许可见 ASCII，是因为 HTTP 请求头没有约定字符编码：同样的字节，有的框架按 UTF-8 解码，有的按 Latin-1，长度和内容都会不同。

第 2～5 条的检查和写入必须是一个整体（同一个写事务），并发请求下的结果和逐个处理一样：

- 同一密钥、同一个 `Idempotency-Key`、同样内容的请求同时到达：只创建一个任务，一个返回 201，其余返回 200 和同一个任务，不能出现 500。
- 同一会话同时发起多个任务：只有一个返回 201，其余返回 409 `session_busy`。

### 查询任务 `GET /v1/runs/{run_id}`

返回 200 `{ "run": … }`。任务对象见 `schemas/run.schema.json`：

- `output`：只有 `completed` 时是最终回复，其余为 null。
- `error`：只有 `failed` 时是错误对象，其余为 null。
- `last_seq`：已持久化的最后一个事件序号，没有事件时为 0。
- `steps`：已发起的模型请求次数。
- `ended_at`：进入终态的时间，未结束时为 null。

### 事件流 `GET /v1/runs/{run_id}/events`

见 [6. 事件流](#6-事件流)。

### 取消 `POST /v1/runs/{run_id}/cancel`

- 未结束的任务：立即变为 `cancelled`，写入 `run.cancelled` 事件，停止正在进行的模型请求、工具执行和确认等待；返回 200 和取消后的任务。
- 已结束的任务：不做任何改变，不产生事件，返回 200 和当前状态。
- 重复取消同样返回 200。

### 确认工具调用 `POST /v1/runs/{run_id}/approvals/{call_id}`

请求体 `{ "decision": "approve" | "reject", "arguments"?: object }`。

按以下顺序处理：

1. 任务不存在或属于其他密钥，或任务里没有这个 `call_id`：404 `not_found`。
2. 请求体不是 JSON 对象、`decision` 不合法、`arguments` 不是对象、`reject` 时带了 `arguments`：400 `invalid_request`。
3. 这个调用已经有决定：决定相同返回 200（不管 `arguments`，也不再产生事件）；决定不同返回 409 `approval_conflict`。
4. 任务当前不在等待这个调用的确认（已取消、已结束、还没轮到它）：409 `run_not_waiting_approval`。
5. `approve` 带的 `arguments` 不符合该工具的参数 Schema：422 `invalid_tool_arguments`，`details.fields` 列出出错的字段。此时调用仍在等待确认，可以重新提交。
6. 记录决定，任务回到 `running`，写入 `tool.approval_resolved` 事件，返回 200 和任务当前状态。之后的处理见 [5. 执行](#5-执行)。

### 会话消息 `GET /v1/sessions/{session_id}/messages`

返回 200 `{ "messages": [...] }`，按写入顺序。消息见 `schemas/message.schema.json`：

- `user`：每个任务的 `input`，在创建任务时写入。
- `assistant`：模型每次回复里非空的文字，`id` 与该回复的 `message.completed` 事件里的 `message_id` 相同。
- `tool`：每个工具调用的结果。`tool_call_id`、`tool_name` 必填，与 `tool.requested` 的 `call_id`、`name` 相同。模型未提供工具名时，`tool_name` 是空字符串。`content` 是交给模型的工具结果原文（见 [5.3](#53-工具结果)）。

任务失败或取消时，没有输出完的回复不写入会话消息；此前已经写入的消息保留。

### 读取笔记 `GET /v1/notes/{note_id}`

返回 200 `{ "note": … }`。笔记见 `schemas/note.schema.json`：`id` 是 `save_note` 结果里的 `note_id`，`run_id` 是保存它的任务，`title`、`content` 是最终执行的参数。笔记不存在或属于其他密钥：404 `not_found`。

### 列出笔记 `GET /v1/notes`

返回 200 `{ "notes": [...], "next_after": string | null }`，包含当前密钥的全部笔记，不分会话，按写入顺序从早到晚排列。

| 查询参数 | 默认值 | 说明 |
| --- | --- | --- |
| `limit` | `50` | 本页最多几条，只含数字 `0-9` 的 1～100；否则 400 `invalid_request`，`details.fields` 为 `["limit"]` |
| `after` | 无 | 只返回写入顺序在这条笔记之后的，取上一页的 `next_after`；笔记不存在或属于其他密钥时 400 `invalid_cursor` |

- 后面还有笔记时，`next_after` 是本页最后一条的 `id`；没有时为 null。
- 笔记归属密钥，会随使用一直增加，所以要分页；从早到晚排列、用最后一条的 `id` 作游标，翻页途中有新笔记写入时，已经读过的不会重复，也不会漏。
- 读取 `/v1/notes` 时没有笔记返回空数组，不是 404。

## 5. 执行

### 5.1 任务状态

```
queued → running ⇄ waiting_approval → completed / failed / cancelled
```

- 开始执行时 `queued` → `running`，写入 `run.started`。
- 遇到需要确认的工具调用时 `running` → `waiting_approval`；收到决定后回到 `running`。
- 模型给出不含工具调用的回复 → `completed`。
- 模型请求出错、超时、超过步数、工具超时、意外错误 → `failed`。
- 取消 → `cancelled`。
- `completed`、`failed`、`cancelled` 是终态，之后状态和事件都不再变化。每个任务**恰好有一个终态事件**（`run.completed`、`run.failed`、`run.cancelled` 之一），而且它是最后一个事件。取消和完成同时发生时，以先持久化的为准。

### 5.1.1 同时执行

不同会话的任务必须能同时执行：服务必须能让至少 **4 个**任务同时处于 `running` 或 `waiting_approval`，即已有 3 个未结束的任务时，再发起的第 4 个仍要在 5 秒内开始执行。等待确认的任务也占名额；在这 4 个名额以内，等待确认的任务不能挡住其他会话的任务。可以用固定大小的线程池等方式限制并发，但大小不能少于 4。

### 5.2 一步

一次模型请求算一步。单个任务最多 8 步：要发起第 9 次请求时，任务 `failed`，错误码 `max_steps_exceeded`。

每一步：

1. 请求模型（见 [8. 模型服务](#8-模型服务)），`steps` 加 1。`messages` 依次是：会话里此前各任务的 `user`、`assistant` 消息，本任务的 `input`，本任务到目前为止的模型回复和工具结果。此前任务的工具调用和工具结果不带：取消或失败的任务可能留下没有结果的调用，带上它，兼容 OpenAI 的服务会拒绝整个请求，会话就再也用不了。同理，此前任务没有输出完的回复不带。`messages` 开头可以有一条 `system` 消息。
2. 模型的文字边到达边写入 `message.delta`；文字结束时写入 `message.completed`，并把整段文字作为一条 `assistant` 消息写入会话。没有文字时这两种事件都不产生。同一次回复的 `message_id` 相同。
3. 回复里没有工具调用：写入 `run.completed`（`output` 为这次回复的文字，没有文字时为空字符串），任务 `completed`。模型因为长度上限停下（`finish_reason` 为 `length`）时，文字是完整收到的、但没有写完，任务仍算 `completed`，`run.completed` 里多一个 `truncated: true`，客户端据此提示；其他情况不带这个字段。
4. 有工具调用：按 `index` 从小到大**逐个**处理，前一个有结果（`tool.completed` 或 `tool.failed`）后才处理下一个；全部有结果后进入下一步。

每个工具调用的处理：

1. 写入 `tool.requested`。`call_id` 由服务生成，不使用模型给的 id。`name` 是必填字符串，模型未提供工具名时写空字符串。参数不是合法 JSON 对象时（包括字符串里有落单的代理项转义），`arguments` 为 null、`raw_arguments` 为原文。
2. 依次检查，失败时写入 `tool.failed`，把错误作为工具结果，**任务继续**：
   - 参数不是合法 JSON 对象，错误码为 `invalid_tool_arguments`。
   - 工具不存在（包括工具名为空字符串），错误码为 `unknown_tool`。
   - 参数不符合该工具的参数 Schema，错误码为 `invalid_tool_arguments`。
3. 需要确认的工具（`save_note`）：写入 `tool.approval_required`，任务进入 `waiting_approval`，等待决定。
   - `reject`：`tool.approval_resolved` 之后写入 `tool.failed`（`tool_rejected`），任务继续。
   - `approve`：用最终参数执行。
4. 执行工具，成功写入 `tool.completed`；失败写入 `tool.failed`：
   - 工具自身出错（如除以零）：`tool_error`，任务继续；
   - 超过 `TOOL_TIMEOUT_MS`：`tool_timeout`，随后任务 `failed`（`tool_timeout`）。到时间就结束等待，不依赖工具自己响应超时。
5. 把工具结果写入一条 `tool` 消息。

工具在本服务里的副作用（`save_note` 写入的笔记）、调用的状态、`tool.completed` 或 `tool.failed` 事件、对应的 `tool` 消息，必须在同一个事务里持久化。任务已经结束时四者都不写。分开写的话，批准后立刻取消，会留下「笔记已保存、任务里却没有记录」。笔记存在，当且仅当有对应的 `tool.completed`。

### 5.3 工具结果

交给模型、并写入 `tool` 消息的工具结果是一段 JSON 文本：

- 成功：工具的结果对象，如 `{"value":3}`；数值是整数时不带小数部分（写 `3`，不写 `3.0`），负零写成 `0`；
- 失败：`{"error":{"code":"tool_rejected","message":"…"}}`，`code` 与 `tool.failed` 事件相同。

### 5.4 内置工具

参数和结果的 Schema 见 `schemas/tools.schema.json`，请求模型时把每个工具的参数 Schema 原样放进 `tools[].function.parameters`：和 `$defs` 里的 `<工具名>_arguments` 逐字段相等，包括各层的 `description`，它们是给模型看的说明。实现可以另外注册自己的工具，这三个必须都在。

| 工具         | 说明                                                                                                                                               | 是否需要确认 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `calculator` | 计算只含数字、小数点、`+ - * /`、括号的表达式，结果 `{ "value": number }`；不能用语言自带的代码求值功能；除以零等无法得到有限数值时为 `tool_error` | 否           |
| `save_note`  | 保存笔记，结果 `{ "note_id": "note_…" }`                                                                                                           | 是           |
| `slow_task`  | 等待 `seconds` 秒后返回 `{ "done": true }`；取消任务时立即停止                                                                                     | 否           |

### 5.5 模型请求出错

不自动重试，任务 `failed`：

| 情况                                           | 错误码                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| 超过 `LLM_TIMEOUT_MS`                          | `llm_timeout`                                                                 |
| 返回 429                                       | `llm_rate_limited`；有 `Retry-After`（秒数）时 `details.retry_after` 为该整数 |
| 连不上模型服务、返回其他非 2xx，或响应无法解析（见下） | `llm_error`                                                                   |
| 连上之后，流在 `data: [DONE]` 之前断开         | `llm_stream_interrupted`                                                      |

「响应无法解析」包括：

- 响应的 `Content-Type` 不是 `text/event-stream`（参数如 `charset` 不影响判断）。
- `data` 不是合法的 JSON 对象，或 `choices` 有值但不是数组。
- 分片里有 `error` 对象：服务开始输出之后才出错时，错误只能放在流里。忽略它会把截断的文字当成完整的回复。
- 单个事件超过 1 MiB（1048576 字节）：流没有总长度，不设上限的话，一条不换行的数据就能占满内存。
- 一次回复的文字和工具参数合计超过 4 MiB（4194304 字节，按 UTF-8 计）：同样是为了限制内存。

执行中出现以上都不是的意外错误时（包括读流过程中服务自身出错，如写库失败），任务 `failed`，错误码 `internal_error`，不能归为模型的错误。

## 6. 事件流

### 6.1 事件

每个事件是一个信封（`schemas/event.schema.json`）：

```json
{
  "seq": 3,
  "run_id": "run_…",
  "type": "message.delta",
  "at": "…",
  "data": { "message_id": "msg_…", "delta": "你好" }
}
```

| 类型                     | 载荷 `data`                                                                       |
| ------------------------ | --------------------------------------------------------------------------------- |
| `run.started`            | `{}`                                                                              |
| `message.delta`          | `{ message_id, delta }`                                                           |
| `message.completed`      | `{ message_id, content }`                                                         |
| `tool.requested`         | `{ call_id, name, arguments: object \| null, raw_arguments? }`                    |
| `tool.approval_required` | `{ call_id, name, arguments }`                                                    |
| `tool.approval_resolved` | `{ call_id, decision, arguments }`，approve 时为最终执行的参数，reject 时为原参数 |
| `tool.completed`         | `{ call_id, result }`                                                             |
| `tool.failed`            | `{ call_id, error: { code, message } }`                                           |
| `run.completed`          | `{ output, truncated? }`                                                          |
| `run.failed`             | `{ error: { code, message, details? } }`                                          |
| `run.cancelled`          | `{}`                                                                              |

事件必须**先持久化再推送**：客户端收到序号为 n 的事件时，查询任务得到的 `last_seq` 不小于 n。

状态变化和对应的事件必须在同一次持久化里完成（同一个事务），客户端收到事件时查询到的状态已经更新：

| 收到的事件               | 查询到的任务状态至少已经是 |
| ------------------------ | -------------------------- |
| `run.started`            | `running`                  |
| `tool.approval_required` | `waiting_approval`         |
| `tool.approval_resolved` | `running`（或之后的状态）  |
| 终态事件                 | 对应的终态                 |

### 6.2 SSE 格式

响应 `200`，`Content-Type: text/event-stream`。连接建立后先发：

```
retry: 1000

```

每个事件：

```
id: 3
event: message.delta
data: {"seq":3,…}

```

`data` 只有一行 JSON。行结束符可以是 LF、CRLF 或单独的 CR（WHATWG 规范允许的三种），客户端都要支持。连接空闲时每 `HEARTBEAT_MS` 毫秒至少发一行注释：

```
: ping

```

客户端必须忽略不认识的事件类型和字段。浏览器原生 `EventSource` 不能带 `Authorization` 请求头，浏览器客户端应当用 fetch 读取响应流自行解析，重连时自己带 `Last-Event-ID`。

### 6.3 游标与续传

- 游标取请求头 `Last-Event-ID`；没有这个请求头时取查询参数 `after`；都没有时为 0。有请求头时完全忽略 `after`。
- 游标必须是只含数字 `0-9` 的字符串，按十进制数值比较（前导零不影响数值，`03` 就是 3），且不大于任务当前的 `last_seq`，否则 400 `invalid_cursor`。位数很多、超出整数范围的游标也必须返回 400，不能报 500。
- 任务已结束且游标等于 `last_seq`：返回 **204**，客户端据此停止重连。
- 其余情况返回 200：先补发序号大于游标的已持久化事件，再接实时事件，按序号连续、不重不漏；发出终态事件后服务端必须在 **5 秒**内关闭连接。任务还没结束时不能关闭连接。
- 补发和实时之间不丢、不重、不乱序，从头连接、带游标续接都一样。一个任务可能有几千个事件，客户端也可能读得很慢，补发会持续很久，任务这期间照常写事件，也可能就此结束：补发途中写入的事件，包括终态事件，都必须按序号发给这条连接。先补发、补发完再开始接收实时事件，途中写入的两边都拿不到；丢掉的如果是终态事件，客户端会一直等下去。
- 用下面任一种做法保证：
  - 先开始接收实时事件并缓冲，再读取已持久化的事件，补发完再转发缓冲的，丢弃序号不大于已发送序号的。缓冲有上限，满了就断开连接让客户端续传，或者从已发送的序号重新补发，不能丢掉放不下的继续发。
  - 实时通知只当作「有新事件」的信号，每次都从已发送的序号往后读已持久化的事件。先开始接收信号，再读第一次。
  - 「读到最后一个已持久化的事件」和「开始接收实时事件」在同一把锁或同一个事务里完成，期间不能写入新事件。
- 客户端只连接、不读取时，积压的数据不能无限占用内存：实现应当在积压超过上限时断开这条连接，客户端按游标续传。补发也要考虑这一点，一个任务可能有几千个事件。一条停住的连接不能影响任务执行和其他连接。
- 客户端断开连接不影响任务执行。同一任务可以同时有多个连接，每个连接都收到完整、有序的事件。

## 7. 持久化与重启

- 任务、会话、消息、事件、笔记必须持久化在 `DB_PATH` 指定的位置。服务重启后，已有的任务、事件、消息、笔记仍可读取。
- 启动时，把所有未结束的任务（`queued`、`running`、`waiting_approval`）改为 `failed`，错误码 `server_restarted`，并写入 `run.failed` 事件。重启前没有执行完的工作不再继续。
- 恢复只在确认独占数据文件之后进行，并在处理任何请求之前完成（见 [2. 启动与配置](#2-启动与配置)）：第二个实例误用同一个数据文件时，不能把正在运行的实例的任务改成 `server_restarted`。

## 8. 模型服务

服务通过 OpenAI Chat Completions 兼容接口请求模型：`POST {LLM_BASE_URL}/chat/completions`，请求体带 `model`、`messages`、`tools`、`stream: true`、`stream_options: { "include_usage": true }`。`model` 取 `LLM_MODEL`；`LLM_API_KEY` 非空时带请求头 `Authorization: Bearer <密钥>`，为空时不带这个请求头。

解析流时必须：

- 逐行读取 `data: …`，遇到 `data: [DONE]` 结束；没收到它连接就断开算 `llm_stream_interrupted`。行结束符可能是 LF、CRLF 或 CR，一次读到的数据可能切在任意位置，包括一个汉字的中间。
- 文字取 `choices[0].delta.content`，按到达顺序拼接。
- 工具调用取 `choices[0].delta.tool_calls[]`，**按 `index` 拼接**：`id` 只保证出现在该调用的第一片。`function.name` 可能只在第一片出现，也可能始终缺失。`function.arguments` 可能被切成任意多片，要全部拼起来再解析。
- 忽略不认识的字段（如 `obfuscation`、`system_fingerprint`）；`choices` 缺失、为 null 或为空数组的分片（如用量分片）不是错误，跳过它。
- 同一次回复可以既有文字又有工具调用，文字照常产生 `message.delta` 和 `message.completed`；多个工具调用的参数分片可以交错到达。
- 分片里有落单的代理项转义（一个表情被切成两片）时，任务不能因此失败，拼不回来的部分用 U+FFFD 代替；事件里不出现落单的代理项，各个 `message.delta` 拼起来仍等于 `message.completed` 的 `content`。

下一步请求时，把上一步的回复作为 `assistant` 消息（带 `tool_calls`），每个工具结果作为 `role: "tool"` 消息（`tool_call_id` 为模型给的 id，`content` 见 [5.3](#53-工具结果)）一起发给模型。`content` 是这次回复的文字，没有文字时为 null 或空字符串。

模拟模型服务（`packages/mock-llm`）在用户消息里按 `[[scenario:名称]]` 选择场景，契约测试用它覆盖上述每种情况；被测服务不需要知道场景的存在。

## 9. 错误码汇总

HTTP 错误：

| HTTP | code                       | 场景                                            |
| ---- | -------------------------- | ----------------------------------------------- |
| 400  | `invalid_request`          | 请求体、请求头或查询参数不合法，`details.fields` 列出字段 |
| 400  | `invalid_cursor`           | 事件流游标不合法或超过 `last_seq`；笔记列表的 `after` 不存在 |
| 401  | `unauthorized`             | 缺少或错误的密钥                                |
| 404  | `not_found`                | 不存在、属于其他密钥，或路径不存在              |
| 409  | `idempotency_conflict`     | 同一幂等键对应不同的请求内容                    |
| 409  | `session_busy`             | 会话已有未结束的任务                            |
| 409  | `approval_conflict`        | 对同一工具调用提交了不同的决定                  |
| 409  | `run_not_waiting_approval` | 任务不在等待这个调用的确认                      |
| 422  | `invalid_tool_arguments`   | approve 带的参数不符合工具参数 Schema           |
| 500  | `internal_error`           | 未预期的服务端错误                              |

任务错误（`run.error`、`run.failed`）：`llm_timeout`、`llm_rate_limited`、`llm_error`、`llm_stream_interrupted`、`max_steps_exceeded`、`server_restarted`、`tool_timeout`、`internal_error`。

工具错误（`tool.failed`，除 `tool_timeout` 外任务继续）：`invalid_tool_arguments`、`unknown_tool`、`tool_rejected`、`tool_timeout`、`tool_error`。

## 10. 验证实现

```bash
pnpm contract --target <实现目录>
```

契约测试读取 `<实现目录>/agent-core.json` 启动被测服务，同时在进程内启动模拟模型服务，并为每组测试设置不同的环境变量（较短的心跳、超时等）。所有用例通过即符合本规格中能从 HTTP 观察到的部分。

- 被测服务只收到契约测试设置的配置：`HOST=127.0.0.1`、随机空闲端口、独立的 `DB_PATH` 等；测试框架自身的环境变量（如 `NODE_ENV`、`VITEST*`）不会传给它。
- 等待就绪的时间取 `agent-core.json` 的 `startupTimeoutMs`（默认 15000）；冷启动慢的实现（如 JVM）把它调大，测试的超时会随之放宽。
- 被测服务没有就绪时，输出「被测服务没有就绪」和服务自己的输出；只有端口被别的程序抢先占用时才换端口重试。
