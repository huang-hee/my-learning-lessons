# Agent 服务核心：Python 参考实现

按 `../spec/README.md` 实现。HTTP 用 FastAPI 和 uvicorn，存储用标准库 `sqlite3`，模型请求用 httpx，请求体和工具参数用 Pydantic 校验。

```bash
pnpm mock-llm                                          # 另开一个终端启动模拟模型
cd projects/agent-core/python
uv run --env-file demo.env python -m agent_core        # 读取 demo.env，监听 http://127.0.0.1:4020
uv run pytest                                          # 内部逻辑的单测
uv run mypy && uv run ruff check && uv run ruff format --check
cd ../../.. && pnpm contract --target projects/agent-core/python   # 跑契约测试
```

`python -m agent_core` 从当前目录找包，所以要在这个目录里运行。

## 目录

和 Node 版一一对应，同名的文件做同一件事。

| 位置 | 职责 | Node 版 |
| --- | --- | --- |
| `agent_core/main.py` | 启动、退出 | `src/main.ts` |
| `agent_core/config.py` | 从环境变量读取配置 | `src/config.ts` |
| `agent_core/app.py` | 组装全部依赖 | `src/app.ts` |
| `agent_core/db/` | 打开数据库、事务、建表、独占数据文件（`<DB_PATH>.lock`） | `src/db/` |
| `agent_core/store/` | 每张表的读写，只做数据存取；`outcomes.py` 是任务的三种结局 | `src/store/` |
| `agent_core/events/` | 事件总线；事件的唯一写入口（先落库再推送、终态只有一个） | `src/events/` |
| `agent_core/services/` | 发起任务、取消、确认工具调用、幂等键 | `src/services/` |
| `agent_core/runner/` | 执行器：请求模型、处理工具调用、等待确认、重启恢复；`deadline.py` 是工具的限时等待 | `src/runner/` |
| `agent_core/llm/` | 读取 SSE、拼接流式分片、请求模型 | `src/llm/` |
| `agent_core/tools/` | 内置工具和四则运算解析器；`base.py` 对应 `types.ts` | `src/tools/` |
| `agent_core/web/` | 应用组装、鉴权、跨域、请求体大小、续传游标、错误与序列化 | `src/http/` |
| `agent_core/routes/` | 各接口的 HTTP 处理，只读参数、调用业务函数、写响应 | `src/routes/` |

- `web/` 对应 Node 版的 `http/`。不叫 `http`、`tools/types.py` 不叫 `types.py`，是为了不和标准库同名：直接运行包里的某个文件时，所在目录排在导入路径最前面，同名的标准库模块会被它遮住。
- 路由表和 JSON 读写由 FastAPI 负责，所以没有 `router.ts`、`json.ts` 的对应文件；`web/json_body.py` 只剩「在处理函数里按需解析请求体」一件事。
- 默认只监听 `127.0.0.1`；在容器里运行时设置 `HOST=0.0.0.0`。同一个数据文件同时只能有一个实例，再开一个时换端口并指定另一个数据文件，如 `PORT=4021 DB_PATH=./data/agent-core-4021.db`。

关键代码用 `# region 名字` … `# endregion 名字` 标出，课文按区域名引用。

## 启动命令

`agent-core.json` 的启动命令是 `uv run --locked --no-dev python -m agent_core`：

- 没有虚拟环境、或者依赖和 `uv.lock` 不一致时，`uv run` 先按锁文件装好再启动；`--no-dev` 只装运行要用的依赖。第一次启动要下载依赖，`startupTimeoutMs` 设为 60 秒。
- `--locked`：`pyproject.toml` 改了却没更新锁文件时直接报错，而不是悄悄改写锁文件。
- `uv run` 会把 SIGTERM、SIGINT 转交给服务进程，退出码也原样传回。契约测试把信号发给整个进程组，服务进程会收到两次同一个信号，`main.py` 只处理第一次。
- 没装 uv 时，契约测试报「无法启动「uv」」。安装方法见 https://docs.astral.sh/uv/getting-started/installation/ 。

不直接写虚拟环境里的解释器（`.venv/bin/python`）：没有先同步过虚拟环境的机器上它不存在，只会得到一个看不出原因的启动失败；Windows 上的路径还是另一个（`.venv\Scripts\python.exe`）。

## SQLite 的用法

`sqlite3` 只有同步接口。整个进程只用一个连接，在事件循环的线程里直接调用；很长的历史分批补发，每批之间让出事件循环。

实测（WAL、`synchronous` 用默认值；数字取决于机器，只用来比较几种写法）：

| 场景 | 在事件循环里直接调用 | 放进单独的线程 |
| --- | --- | --- |
| 写一个事件（读序号、插入、更新、提交）的耗时 | 中位 0.035 ms，p99 0.2 ms | 中位 0.75 ms（多了线程切换） |
| 4 个任务各每秒写 50 个事件，事件循环的延迟 | p99 0.9 ms | p99 0.7 ms |
| 同上，打开 `fullfsync`（macOS 上让每次提交真正刷到磁盘）模拟慢磁盘，单次写约 3 ms | p99 4.9 ms，最大 8 ms | p99 0.7 ms |
| 一次查出 2 万条事件并解析 JSON | 占住事件循环约 39 ms | 最大延迟 3 ms（`sqlite3` 在执行 SQL 时会释放 GIL，解析 JSON 时不会） |

补发很长的历史时，每批查多少条对其他连接的影响（5 个连接同时补发 2 万条事件，另一个每 20 毫秒输出一片的流，相邻两片的最大间隔，空载 22 毫秒）：

| 每批条数 | 不分批 | 2000 | 500 | 100 |
| --- | --- | --- | --- | --- |
| 最大间隔 | 约 650 ms | 130～200 ms | 约 50 ms | 约 30 ms |

所以：

- 单次读写都在 1 毫秒以内，直接调用就够了。真正会长时间占住事件循环的只有「一次读出很长的历史」，分批解决。
- 放进线程以后每次读写都要 `await`，取消可能发生在「已经提交」和「发布到总线」之间：事件写进了数据库，却没有推送给正在连接的客户端，要等下一个事件到来才会一起补上。直接调用时写库、提交、发布之间没有 `await`，不会被打断。
- 磁盘每次提交都很慢（网络文件系统、刷盘很慢的云盘）时，写入才值得挪到单独的线程，那时要让数据库线程自己按提交顺序发布事件。

## 和 Node 版不同的地方

- 取消：Node 版把 `AbortSignal` 一路传给 `fetch` 和工具；这里每个任务是一个 `asyncio.Task`，`task.cancel()` 让任务从当前停着的 `await` 处收到 `CancelledError`，模型请求、工具、等待确认都不用额外传信号。`CancelledError` 不是 `Exception` 的子类，`except Exception` 不会把它吞掉。
- 后台任务：`asyncio.create_task` 返回的任务要有人引用，否则可能执行到一半被回收；`runner/active_runs.py` 持有它们，并在结束回调里记录没人接的异常。不用 `TaskGroup`：组里一个任务出错会取消其他所有任务。
- 超时：`asyncio.timeout` 包在读流的循环外面，不写进异步生成器里；工具的超时用 `runner/deadline.py`，到时间就不再等，不依赖工具响应取消。
- 退出：资源按 `with` 的嵌套创建，退出时自然倒序收尾。uvicorn 默认把第二次 SIGINT 当作强制退出、并在结束后重新触发信号，`main.py` 的 `AgentServer` 改掉了这两点。
- 鉴权写成 ASGI 中间件：FastAPI 在执行依赖之前就解析了请求体，没法做到规格要求的「先鉴权」。跨域也没用 Starlette 自带的中间件，原因写在 `web/cors.py`。
- 请求体限制 1 MiB。事件流连接积压超过 1000 个事件时，在同一连接上重建订阅，从最后已发送的序号查库补发。发给客户端的序号始终连续，由 `event_stream` 里唯一的发送处核对：接不上时先从库里补；退出时没补发完就直接结束，剩下的由客户端重连后续传。客户端断开时，响应显式关闭生成器并取消订阅，后台任务继续执行。退出时最多等连接收尾 2 秒。
- 模型请求不读取 `HTTP_PROXY` 等代理环境变量（httpx 默认会读），和 Node 的 `fetch` 一致。

在 Windows 上，数据文件的锁由 SQLite 用 `LockFileEx` 实现，进程结束后由系统释放；系统释放锁可能有短暂延迟，紧接着重启时最多等 0.5 秒。Windows 没有 SIGTERM，契约测试在 Windows 上直接结束进程树。
