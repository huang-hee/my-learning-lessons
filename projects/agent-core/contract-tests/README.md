# Agent 服务核心契约测试

只通过 HTTP 检查 `../spec` 规定的行为，不引用任何实现代码，四门语言的实现共用。

```bash
pnpm contract --target <实现目录>                       # 如 projects/agent-core/node
pnpm contract --target <实现目录> --junit report.xml    # 另外输出 JUnit XML，供判题读取
pnpm contract --target <实现目录> -- tests/06-cancel.test.ts   # 只跑部分文件，-- 之后的参数交给 vitest
pnpm contract --target <实现目录> --extended            # 只跑扩展集合 tests-extended/
```

`tests/` 是默认集合，各语言实战课的判题跑的就是它，加减用例要同时改这几节课写的条数。规格要求、但判题不检查的放进扩展集合 `tests-extended/`，用来检查四份参考实现，CI 对每份实现都跑两个集合。

运行方式：

- 读取 `<实现目录>/agent-core.json`，按其中的 `start` 启动被测服务；每个测试文件启动自己的实例，使用独立的临时数据文件、随机端口、`HOST=127.0.0.1` 和所需的环境变量（较短的心跳、超时等）。测试框架自己的环境变量不会传给被测服务。
- 用 `java` 启动的服务加上 `-Xmx512m -XX:MaxMetaspaceSize=256m`，`start` 里自己写了 `-Xmx` 时以它为准。
- 等待就绪的上限取 `agent-core.json` 的 `startupTimeoutMs`（默认 15000），钩子和重启类用例的超时随之放宽。没有就绪时报「被测服务没有就绪」并附上服务输出；只有端口被别的程序占用、或者连上的不是自己启动的进程时才换端口重试，3 次都这样按电脑的问题报告。服务说端口被占用、给它的端口却空闲时，是它没有用 `PORT` 指定的端口，按练习代码的问题报告。
- 默认配置启动失败两次、而且还没有一个实例就绪过时，后面的用例直接报同一个原因，不再逐个启动。
- 被测服务在判题途中自己退出时，正在判的那一条说明退出码或信号和最后的输出，同一个实例上后面的用例只说「这条没有判」，不逐条报连接失败。
- 任务超过 5 秒还是 `queued`、或者终态事件之后 5 秒连接还没关闭时，直接报出原因，不等满整个超时（这两个时限写在规格里）。
- 一条任务满 5 秒仍是 `queued`、之后这个实例上也没有任何任务开始执行时，认为它卡住了：第二条任务等 1 秒，再往后的等 100 毫秒，每次都先确认自己和第一条都还是 `queued`。看到任何任务开始执行，就恢复按 5 秒判断。符合规格的实现不会走到这里。新启动的实例重新按 5 秒判断；有两个实例等满过、而且本次运行从没有任务开始执行过时，缩成 2 秒。
- Windows 没有 SIGTERM 和 SIGINT，建符号链接要额外权限，`04-restart` 里的 4 条在 Windows 上跳过，判题结果里列为「这个系统上不检查」。
- 模拟模型服务（`@mll/mock-llm`）在测试主进程里启动，所有实例共用。
- 响应、事件、消息都用 `../spec/schemas` 里的 JSON Schema 校验。
- 被测服务在独立的进程组里运行；测试结束、失败或按 Ctrl+C 中断时，运行器会结束所有被测服务。

测试文件按 2.19 课程的步骤编号：`01-storage` 到 `08-*`，用例名以「第 N 步」开头，`00-basics` 是起始代码已经提供的部分。每条用例归到它最早能通过的那一步：要先有一个结束的任务才能测的（如同一会话并发发起任务），放在第 4 步执行器里，而不是第 2 步。

## 测试文件

| 文件 | 检查什么 |
| --- | --- |
| `00-basics` | 就绪检查、路径逐字匹配、配置检查 |
| `01-storage` | 查询不存在的数据、笔记列表的参数 |
| `02-create-run` | 发起任务、请求体的各种不合法情况 |
| `03-event-stream` | 响应头、`retry`、心跳 |
| `04-executor`、`04-restart` | 任务的完整过程、模型出错；退出、重启、独占数据文件 |
| `04-model-request` | 模型实际收到的请求：模型名、密钥、历史、工具定义、工具结果 |
| `04-model-stream` | 解析模型的流：任意切分、三种换行、报错分片、大小上限 |
| `05-tools`、`05-approvals` | 工具调用、人工确认 |
| `05-calculator` | 计算器的结果、优先级、不合法的表达式 |
| `05-notes` | 批准后的笔记确实保存、分页 |
| `05-concurrency` | 50 个会话同时执行，数据完整、互不串扰 |
| `06-cancel` | 取消，以及取消和完成、批准同时发生 |
| `07-resume` | 断线续传、大量补发、补发途中任务还在写事件、停止读取的连接 |
| `08-auth`、`08-cors`、`08-idempotency` | 鉴权与归属、跨域、幂等 |

扩展集合：

| 文件 | 检查什么 |
| --- | --- |
| `07-shutdown` | 补发途中收到 SIGTERM：已经发出的事件序号连续，重启后续传能补齐剩下的。Windows 上跳过 |

## 写新用例

- 断言行为和数据，不只看状态码和字段是否存在。能从外部读到结果的（笔记、会话消息、模型收到的请求），就读出来逐字比较。
- 让模型按需要回复，用模拟模型的可传参场景：`callTool()` 让它调用指定的工具，`rawStream()` 让它返回指定的原始分片。`modelRequests()` 取出模型收到的请求。
- 涉及并发时，不断言谁先谁后，断言无论谁先都必须成立的关系（如「有笔记当且仅当有 `tool.completed`」）。
- 加完用例，在 `src/self-check/mutations.ts` 里加一处它应当拦住的错误（扩展集合的写上 `extended: true`），运行自检确认真的拦得住。

## 自检

`self-check` 把参考实现复制到临时目录，逐个植入下表的错误，确认对应的用例失败。植入前先确认同样的用例全部通过。

```bash
pnpm --filter @mll/agent-core-contract-tests self-check                  # 全部；需要 uv、cargo 和 mvn
pnpm --filter @mll/agent-core-contract-tests self-check --target node    # 只用 Node 版
pnpm --filter @mll/agent-core-contract-tests self-check --only 笔记      # 只跑名字含「笔记」的
```

表格由 `mutations.ts` 生成，改了之后加 `--write-readme` 运行一次；两边不一致时自检会报错。

<!-- self-check:start 由 self-check --write-readme 生成 -->

| 植入的错误 | 实现 | 拦住它的用例 |
| --- | --- | --- |
| 批准后的笔记不入库，`tool.completed` 照常发出 | node | `05-notes`「批准后按 note_id 读到笔记」 |
| 批准时改了参数，仍按模型给的原参数保存 | node | `05-notes`「批准时改了参数：保存的是改过的内容」 |
| 笔记和 `tool.completed` 分两个事务写，中间可以被取消打断 | python | `06-cancel`「批准和取消几乎同时到达」 |
| 按 id 读取笔记时不检查归属 | node | `08-auth`「其他密钥的笔记」 |
| 笔记列表里混进其他密钥的笔记 | node | `08-auth`「其他密钥的笔记」 |
| 笔记列表按 id 排序，不按写入顺序 | node | `05-notes`「按写入顺序排列」 |
| 最后一页的 `next_after` 不是 null | node | `05-notes`「按写入顺序排列」 |
| `after` 指向不存在的笔记时，当成从头开始 | node | `01-storage`「笔记列表的 after 指向不存在的笔记」 |
| 计算器只算第一个空格之前的内容，`1 + 2` 得 1 | node | `05-calculator`「计算 "1 + 2" 得到 3」 |
| 连续的除法从右往左算，`8/4/2` 得 4 | node | `05-calculator`「计算 "8/4/2" 得到 1」 |
| 表达式后面多出的内容被忽略，`1 2` 得 1 | node | `05-calculator`「"1 2" 无法得到有限数值」 |
| 整数结果写成 `3.0` | rust | `05-calculator`「1+2 的结果写成整数 3」 |
| 同时执行的任务多于 3 个时，丢掉工具消息 | node | `05-concurrency`「50 个会话同时执行带工具的任务」 |
| 取消和完成同时发生时，写入两个终态事件 | node | `06-cancel`「取消与完成几乎同时发生」 |
| 发给模型的请求不带会话历史 | node | `04-model-request`「同一会话的下一个任务带上此前每个任务的 user、assistant 消息」 |
| 模型名写死，不读 `LLM_MODEL` | node | `04-model-request`「模型名取 LLM_MODEL」 |
| 请求模型时不带 `LLM_API_KEY` | node | `04-model-request`「模型名取 LLM_MODEL」 |
| 把此前任务的工具结果也带给模型 | node | `04-model-request`「此前任务的工具调用和工具结果不带给模型」 |
| 交给模型的工具结果是空的 | node | `04-model-request`「下一步的请求带上本次回复的 tool_calls」 |
| 工具的参数 Schema 少了说明 | node | `04-model-request`「工具的参数 Schema 和规格逐字段相等」 |
| 步数上限多放过一次请求 | node | `04-model-request`「超过步数上限时，模型一共只收到 8 次请求」 |
| 本机的模型请求经过环境变量里的代理 | rust | `04-model-request`「环境里有代理变量时」 |
| 忽略流里的 `error` 分片，把截断的文字当成完整回复 | node | `04-model-stream`「输出到一半收到 error 分片」 |
| 模型的流提前断开时，把已收到的文字当成完整回复 | node | `04-executor`「模型的流在 [DONE] 之前断开」 |
| 不看响应的 `Content-Type`，网页也当成流来读 | node | `04-model-stream`「Content-Type 是 text/html」 |
| 因为长度上限停下时没有标出 `truncated` | node | `04-model-stream`「因为长度上限停下时任务仍算完成」 |
| 逐块解码时不保留切断的字节，汉字变成乱码 | node | `04-model-stream`「行结束符是 LF，数据逐字节到达」 |
| 只认 `\n` 换行，用单独的 `\r` 分行时读不出事件 | node | `04-model-stream`「行结束符是 CR，数据逐字节到达」 |
| 单个事件不设上限 | node | `04-model-stream`「单个事件超过 1 MiB」 |
| 工具调用的参数分片不按 `index` 拼接 | node | `05-tools`「同一次回复既有文字又有两个调用、参数分片交错」 |
| 一个表情被切成两片时，推送的文字和保存的文字不一样 | node | `04-model-stream`「一个表情的两半落在两个分片里」 |
| 补发只发第一页，后面的事件漏掉 | node | `07-resume`「一次补发几千个事件」 |
| 先补发、补发完再订阅，补发期间写入的事件丢失 | node | `07-resume`「第一次连接：补发期间写入的事件」 |
| 先查一次历史发完、再订阅，补发期间写入的事件丢失 | python | `07-resume`「带 Last-Event-ID 续接：补发期间写入的事件」 |
| 补发期间收到的实时事件没有补上，任务结束后客户端一直等不到终态 | node | `07-resume`「任务在补发途中结束」 |
| 补发和实时的衔接处不按序号去重，同一个事件发两次 | node | `07-resume`「历史要分很多批查：补发期间写入的事件」 |
| `after` 优先于 `Last-Event-ID` | node | `07-resume`「带 Last-Event-ID 时从它之后续传」 |
| 取消只改状态，不中止正在进行的模型请求 | node | `06-cancel`「取消后立即中止正在进行的模型请求」 |
| 请求体大小不设上限 | node | `02-create-run`「请求体超过 1 MiB」 |
| 接受落单的代理项，存进数据库后变样 | node | `02-create-run`「（在 input 里）」 |
| 路径末尾多一个斜杠时重定向到原来的接口 | python | `00-basics`「路径逐字匹配」 |
| `GET //` 得到 500 | node | `00-basics`「不能当成地址解析的请求目标」 |
| 同一个幂等键换了 `session_id`，仍当成重放 | node | `08-idempotency`「input 相同但 session_id 不同」 |
| 幂等键不分调用方，拿到别人的任务 | node | `08-idempotency`「不同的密钥可以使用相同的 Idempotency-Key」 |
| 接受含空格的幂等键 | node | `08-idempotency`「（含空格）」 |
| `PORT=+4020` 也能启动 | node | `00-basics`「PORT 为 "+4020" 时启动失败」 |
| 通过符号链接能对同一个数据文件启动两个实例 | node | `04-restart`「通过符号链接指到同一个数据文件」 |
| 重启后，上次没结束的任务一直停在 running | node | `04-restart`「重启后，未结束的任务变为 failed」 |
| 收到 SIGINT 后以非 0 的退出码结束 | python | `04-restart`「收到 SIGINT 后以退出码 0 结束」 |
| 批准后的笔记不入库（Rust） | rust | `05-notes`「批准后按 note_id 读到笔记」 |
| 计算器只算第一个空格之前的内容（Rust） | rust | `05-calculator`「计算 "1 + 2" 得到 3」 |
| 同时执行的任务多于 3 个时，丢掉工具消息（Rust） | rust | `05-concurrency`「50 个会话同时执行带工具的任务」 |
| 发给模型的请求不带会话历史（Rust） | rust | `04-model-request`「同一会话的下一个任务带上此前每个任务的 user、assistant 消息」 |
| 模型名写死（Rust） | rust | `04-model-request`「模型名取 LLM_MODEL」 |
| 请求模型时不带密钥（Rust） | rust | `04-model-request`「模型名取 LLM_MODEL」 |
| 批准后的笔记不入库（Java） | java | `05-notes`「批准后按 note_id 读到笔记」 |
| 计算器只算第一个空格之前的内容（Java） | java | `05-calculator`「计算 "1 + 2" 得到 3」 |
| 同时执行的任务多于 3 个时，丢掉工具消息（Java） | java | `05-concurrency`「50 个会话同时执行带工具的任务」 |
| 发给模型的请求不带会话历史（Java） | java | `04-model-request`「同一会话的下一个任务带上此前每个任务的 user、assistant 消息」 |
| 模型名写死（Java） | java | `04-model-request`「模型名取 LLM_MODEL」 |
| 请求模型时不带密钥（Java） | java | `04-model-request`「模型名取 LLM_MODEL」 |
| 整数结果写成 `3.0`（Java） | java | `05-calculator`「1+2 的结果写成整数 3」 |
| 先补发、补发完再订阅，补发期间写入的事件丢失（Java） | java | `07-resume`「第一次连接：补发期间写入的事件」 |
| 发起任务的方法没有事务，提交后的通知被丢弃，任务一直停在 queued | java | `04-executor`「事件依次为 run.started」 |
| 不处理 SIGTERM，以 143 退出（Java） | java | `04-restart`「收到 SIGTERM 后关闭事件流连接并以退出码 0 结束」 |
| 关服时停下补发，跳过没发完的历史，把后面的事件照样发出去 | java | `07-shutdown`「补发途中收到 SIGTERM」 |

<!-- self-check:end -->

有一项要求契约测试不检查：客户端停止读取时，服务应当断开积压过多的连接。内存占用从外部看不出来，由各实现的单元测试负责；契约测试只确认停住的连接不影响任务和其他连接。
