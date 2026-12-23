# lesson-kit（Python）

Python 课程判题共用的工具，Node 课程的同类工具是 [`@mll/lesson-kit`](../lesson-kit/README.md)。包含：

| 部分 | 作用 |
| --- | --- |
| 判题插件 | 装上就自动加载：把用例 docstring 第一行记成要求；被测代码抛出的异常写成三段式说明；判题结束或中断时收尾 |
| 被测代码 | `import_target` 按 `LESSON_TARGET` 导入学习者的模块，导入失败时给三段式说明 |
| 说明与断言 | `explain`、`assert_equal`、`assert_raises`、`assert_raises_async`、`assert_no_raise`、`call_within`、`await_within` |
| 临时服务 | `start_postgres`、`start_redis`：调用 Node 版的命令行，来源、清理规则和 Node 判题完全一致 |
| 模拟模型 | `start_mock_llm`：在子进程里运行仓库的 `packages/mock-llm` |
| 子进程 | `start_python`、`run_python`：起进程、等就绪、收输出、发信号、到时结束，不留后代进程 |

只有两节以上的课要用的才放进来；某节课自己用的（如统计内存、数调用次数）写在课程目录里。

## 引用

`pnpm new:lesson <编号> --template python` 生成的骨架已经写好。手动加时，课程的 `pyproject.toml`：

```toml
[dependency-groups]
dev = ["lesson-kit", "pytest==9.2.0", "pytest-timeout==2.4.0", "ruff==0.17.7"]

[tool.uv.sources]
# 课程目录在 lessons/<阶段>/<课程>/，往上三级是仓库根目录
lesson-kit = { path = "../../../packages/lesson-kit-py", editable = true }
```

再在课程目录运行 `uv lock`。

- **可编辑安装**（`editable = true`）：课程的虚拟环境里只有一个指向 `packages/lesson-kit-py/src` 的 `.pth` 文件。改了本包的代码，各课马上用上新代码，不用重新锁定、重新安装；改了本包的 `pyproject.toml`（依赖、入口点、版本）才要在每个用到它的课程目录重新 `uv lock`。
- **锁文件各平台一致**：`uv.lock` 里记的是相对路径 `../../../packages/lesson-kit-py` 和本包声明的依赖，不含本机路径。
- **第一次运行**：学习者克隆后第一次 `pnpm lesson test`，`uv run` 建课程的虚拟环境时顺带装好本包。构建后端是 uv 自带的 `uv_build`，本机 uv 版本落在 `pyproject.toml` 写的范围里时不用下载；不在范围里时 uv 会从 PyPI 下载一份，和下载 pytest 一样需要联网一次。
- 判题插件通过入口点 `pytest11` 自动加载，课程的 `conftest.py` 不用写任何注册代码。设置了 `PYTEST_DISABLE_PLUGIN_AUTOLOAD` 时不会加载。
- 本包依赖 `pytest>=9.2,<10`，具体版本由课程写死。

## 最小例子

```python
# tests/conftest.py
from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")  # 导入一次；失败时每条用例都给出同一段说明
def tools() -> ModuleType:
    return import_target("tools")
```

```python
# tests/test_tools.py
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within


def test_merge(tools: ModuleType) -> None:
    """合并设置时不改动传入的字典"""  # 第一行就是判题输出里的要求
    defaults = {"model": "a"}
    merged = call_within(lambda: tools.merge_settings(defaults, {"model": "b"}), seconds=2)
    assert_equal("merge_settings 返回合并后的新字典", expected={"model": "b"}, actual=merged)
    assert_equal("传入的 defaults 不能被改动", expected={"model": "a"}, actual=defaults)


def test_bad_limit(tools: ModuleType) -> None:
    """limit 不是正数时报错"""
    assert_raises(
        ValueError, lambda: tools.truncate_title("abc", 0), note="limit=0 时应当抛出 ValueError"
    )
```

学习者的 `tools.py` 有语法错误时，判题输出是：

```text
没满足的原因：
  ✗ 上面 2 条要求的原因相同：
    说明：workspace/3.1/tools.py 有语法错误，Python 没法读懂这个文件
          位置：workspace/3.1/tools.py 第 10 行：def merge_settings(defaults, overrides)
    期望：代码能被 Python 解析
    实际：SyntaxError: expected ':'
```

## 判题插件

不用调用，装上就生效：

- **要求**：测试函数 docstring 的第一行记成 JUnit 报告里的 `requirement` 属性，`pnpm lesson test` 用它作为要求名。
- **三段式说明**：用例里抛出的不是断言失败的异常时，失败说明换成「说明、期望、实际」三段，附学习者代码里出错的那一行，不贴英文调用栈：
  - 从学习者的模块里取一个不存在的名字（`AttributeError`）：「在 workspace/3.1/tools.py 里没找到 parse：名字拼错了，或者还没写」。
  - 学习者代码抛出的异常（含他自己写的 `assert`）：异常类型的中文解释、出错的那一行、Python 给的原文。
  - 学习者代码调用 `sys.exit`：说明函数里不能退出进程。
  - 判题调用学习者的函数、协程函数、方法或类时参数对不上（参数名拼错、少一个参数、该按位置传的写成了仅关键字参数）：说明是哪个函数、判题怎样调用（几个位置参数、哪些关键字参数）、学习者的函数现在接受哪些参数和定义所在的那一行，期望「按要求里的签名定义参数」。判断条件：`TypeError` 抛在判题这一侧、报错文字是参数对不上的那几种、被调用的对象定义在学习者代码里；判题工具转手调用（如 `call_within(functools.partial(...))`）时不显示那一行调用。学习者自己的代码里调用错了，仍按「学习者代码抛出的异常」说明。
  - 异常在判题代码里抛出（如学习者返回了 `None`，判题去解包）：说明「出错的地方不在你的代码里，常见原因是返回值的类型或结构和要求不一致」。
  - 判题等学习者的代码等到了超时（`TimeoutError`、HTTPX 的 `ReadTimeout` 等，不是在学习者代码里抛出的）：「判题等了 6 秒没有等到 POST /v1/chat 的响应」。用 `waiting_for` 写明在等什么，说明更具体。
  - 判题测试自己的 `assert`、`pytest-timeout` 的超时、跳过：不改，交给 `pnpm lesson test` 按原来的规则显示。
  - 原始调用栈放进 pytest 输出里的「lesson-kit：原始调用栈」一节，`pnpm lesson test --verbose` 能看到。
  - 装饰器少写一层 `return`、`@wraps` 后面漏了 `(func)`、包装函数没有接住全部参数或写成了 `async def`：说明是哪一种，怎么改。
  - 学习者的格式器、处理器里抛出异常：`logging` 会接住它，只往标准错误打印一段 `--- Logging error ---`。用例没通过时，说明里补上这个异常和它在学习者代码里的位置；`run_python`、`start_python` 起的子进程也一样。
- **KeyboardInterrupt**：`pnpm lesson test` 起的判题里，它一路抛到 pytest 时只算这条用例没通过，后面的照常判。直接运行 pytest 时照常中断。
- **超时**：每条用例开始、结束时把结果写进环境变量 `MLL_JUDGE_PROGRESS` 指定的文件，整次判题超时被强制结束后，`pnpm lesson test` 仍能显示已经有的结果和卡在哪一条。
- **没有跑完**：测试中途停下时，没跑到的用例也写进报告，`pnpm lesson test` 把它们单列在「没有跑到的要求」里，不算满足。
- **内存**：判题进程用的内存超过 2 GB 时，在正在运行学习者代码的线程里抛出一个 `except Exception` 接不住的异常，这条用例记为「用的内存太多，被判题打断」，附代码停在哪一行，后面的用例照常运行。停不下来、又涨了一半时结束进程，说明里写出当时在哪一行。Windows 上不检查，子进程不算在内。macOS 的沙盒里运行不了 `ps`，改按进程用过的最多内存算，照样打断。没有启用或换了算法时，pytest 的输出末尾有一行「内存保护：……」写明原因，`pnpm lesson test <编号> --verbose` 能看到。
- **关闭事件循环时卡住**：pytest-asyncio 在每条用例结束后关闭事件循环，要等所有任务结束。学习者的任务接住 `CancelledError` 后接着等时，它会一直等下去；插件发现卡在这一步超过 3 秒就打断，这条用例记为「用例结束后关闭事件循环时，被测代码创建的任务取消后 3 秒还没结束」，后面的用例照常运行。
- **大量输出**：每段捕获的输出只保留最后 2 万个字符。
- **收尾**：判题结束、被 Ctrl+C、收到 SIGTERM 或 SIGHUP（课程命令超时或被中断时会发）时，结束本包启动的子进程和服务。
- **不退出的线程**：判题结束时被测代码起的非守护线程还没结束，解释器退出时会一直等它。插件等 1 秒后在标准错误里说明原因，直接以原来的退出码结束测试进程；被测代码用 `multiprocessing` 起的、还没结束的子进程先被结束。

## 接口

```python
from lesson_kit import ...

# ---- 被测代码 ----
def lesson_dir() -> Path  # 课程目录：pytest -c 指定的 pyproject.toml 所在目录；只能在 pytest 里用
def target_dir() -> Path  # 环境变量 LESSON_TARGET；没有时是 lesson_dir()/solution
def import_target(name: str, *, timeout: float = 5.0) -> ModuleType

# ---- 说明与断言（失败时抛出 AssertionError 的子类，文字是三段式说明） ----
def explain(note: str, *, expected: object, actual: object) -> str  # "说明\n期望：…\n实际：…"
def assert_equal(note: str, *, expected: object, actual: object) -> None  # 期望、实际用 repr 显示
def call_within[T](call: Callable[[], T], *, seconds: float, note: str | None = None) -> T
async def await_within[T](awaitable: Awaitable[T], *, seconds: float, note: str | None = None) -> T
def waiting_for(what: str) -> ContextManager[None]  # 写明这一步在等什么，同步、异步代码里都写 with
def assert_raises[E: BaseException](
    expected: type[E] | tuple[type[E], ...], call: Callable[[], object], *, note: str, seconds: float | None = None
) -> E  # 返回抛出的异常
async def assert_raises_async[E: BaseException](
    expected: type[E] | tuple[type[E], ...], awaitable: Awaitable[object], *, note: str, seconds: float | None = None
) -> E
def assert_no_raise[T](call: Callable[[], T], *, note: str, seconds: float | None = None) -> T

# ---- 临时服务 ----
SERVICE_STARTUP_TIMEOUT: float  # 180.0，等就绪的上限；起服务的夹具不要用更短的 pytest-timeout
def start_postgres(*, sources: Sequence["env" | "local" | "docker"] | None = None,
                   startup_timeout: float | None = None) -> PostgresService
def start_redis(*, sources=None, startup_timeout=None) -> RedisService

class PostgresService:  # RedisService 相同，只是把 create_database 换成 flush
    url: str            # 带随机密码的连接地址，直接用它连接
    source: str         # 实际用的来源：env、local、docker
    version: str        # 服务端版本，如 "18.6"
    detail: str         # 程序目录、容器名（密码已隐去）
    pid: int            # 看护进程的进程号
    def create_database(self) -> Database  # 新建空库，名字随机
    def stop(self) -> None                 # 结束并清理；可以重复调用；支持 with
class RedisService:
    def flush(self) -> None                # 清空本次的数据
class Database:
    name: str
    url: str
    def drop(self) -> None                 # 支持 with，退出块就删库

class ServiceUnavailableError(LessonKitError):  # 都没有可用来源
    kind: str; reason: str; attempts: list[dict[str, str]]

# ---- 模拟模型 ----
def start_mock_llm() -> MockLlm
class MockLlm:
    url: str       # 如 http://127.0.0.1:52341
    base_url: str  # url + "/v1"，可直接作为 LLM_BASE_URL
    pid: int
    def stop(self) -> None  # 支持 with

# ---- 子进程 ----
def start_python(args: Sequence[str], *, cwd: str | Path | None = None,
                 env: Mapping[str, str | None] | None = None,
                 ready: str | re.Pattern[str] | None = None, ready_timeout: float = 10.0) -> PythonProcess
def run_python(args: Sequence[str], *, timeout: float, cwd=None, env=None,
               input: str | None = None) -> PythonResult  # 字段：args、returncode、stdout、stderr

class PythonProcess:  # 支持 with，退出块就 stop()
    args: list[str]; pid: int
    command: str            # 给学习者看的命令，如 "python -m consumer"
    stdout: str; stderr: str  # 到目前为止的输出，各最多保留最后约 100 万个字符
    returncode: int | None  # 还在运行时是 None
    def wait_for(self, pattern: str | re.Pattern[str], *, timeout: float = 10.0) -> re.Match[str]
    def wait(self, timeout: float) -> int
    def send_signal(self, sig: int) -> None
    def stop(self, grace: float = 5.0) -> int | None  # 先 SIGTERM，等 grace 秒，再结束整组
    def kill(self) -> None

def environment_problem(problem: str) -> NoReturn  # 问题出在这台电脑上：整次判题没有结论，自动再判一次
class LessonKitError(Exception)  # 环境或用法问题（找不到仓库、服务起不来、模块重名），文字是三段式说明
```

### 被测代码

- `import_target("fetcher")` 导入 `被测代码目录/fetcher.py`；`import_target("notes.cli")` 导入 `被测代码目录/src/notes/cli.py`（src 布局）或 `被测代码目录/notes/cli.py`，先找 `src`。
- 导入时被测代码目录排在 `sys.path` 最前面，导入完移到最后：学习者的模块之间可以互相导入（包括函数里的延迟导入），和标准库同名的学习者文件又不会遮住判题要用的模块。要导入的名字已经是别处加载的模块（如学习者的文件叫 `json.py`）时抛出 `LessonKitError`，课程的模块名不要和标准库、依赖、`tests/` 下的文件重名。
- 导入失败时抛出三段式说明：找不到文件（列出目录里有哪些 `.py`）、语法或缩进错误（出错的那一行）、缺少依赖、模块顶层抛出异常、调用 `sys.exit`、超过 `timeout` 秒还没导入完（模块顶层有死循环、启动了服务）。同一个模块失败过一次，之后直接给出同样的说明，不再等一遍。
- 导入在主线程里进行（模块顶层可以注册信号处理函数）。超时的打断方式见下面的「各平台」。

### 限时

- `call_within(call, seconds=…)` 在**另一个线程**里调用：死循环、一直等待都不会卡住测试进程，Windows 上也一样，到时间就以三段式说明失败，说明里带「卡在：……第 N 行」。因此 `call` 里不能注册信号处理函数（只有主线程能），需要主线程的放进 `start_python`。超时后那个线程还在跑：纯 Python 的死循环会被反复打断停下，卡在不返回的 C 调用里的线程（如 `time.sleep(1000)`）留在后台，是守护线程，不影响进程退出。
- `await_within(awaitable, seconds=…)` 把它包成任务在当前事件循环里等：
  - 到时间没完成：取消它，说明里带它卡在哪一行；取消后 1 秒还不结束（学习者接住了 `CancelledError`），让它正在等的那个 Future 抛出一个 `except asyncio.CancelledError` 接不住的异常，强制结束它，否则测试结束时 pytest-asyncio 关闭事件循环会一直等它。
  - 事件循环被卡住（`async def` 里 `time.sleep`、不 `await` 的死循环）：超过 `seconds + 0.5` 秒时打断，说明「事件循环被卡住了」和卡住的那一行。
  - 判断「等太久」和「卡住事件循环」的写法要分开时（如 3.9 要区分学习者自己抛出的 `TimeoutError`），在课程里自己写，用 `explain` 组织说明。
- `with waiting_for("响应头：先返回流式响应，再逐片读模型"):` 自己不限时，只写明里面在等什么。里面的代码等到超时（`TimeoutError`、HTTPX 的 `ReadTimeout`、`subprocess.TimeoutExpired`）时，说明写成「判题等了 6 秒没有等到响应头：先返回流式响应，再逐片读模型」。`what` 接在「没有等到」后面。
- `assert_raises`、`assert_raises_async`、`assert_no_raise` 给了 `seconds` 时分别按 `call_within`、`await_within` 限时。要调用的函数不存在、调用时参数对不上，它们给出和判题插件相同的说明，不写成「期望抛出 ValueError，实际抛出了 TypeError」。
- 即使写了 `assert_raises(KeyboardInterrupt, …)`，`KeyboardInterrupt` 也会原样抛出。`call_within` 会把工作线程抛出的异常带回调用线程，主线程里未捕获的 `KeyboardInterrupt` 会中断整次判题。要检查学习者的代码有没有吞掉这个异常，在传给 `call_within` 的函数里用 `try/except KeyboardInterrupt` 接住它，返回观察结果，再到外面做断言。
- 这些函数收到返回协程的同步函数时抛出 `LessonKitError`，提示改用异步版本。
- 课程 `pyproject.toml` 里的 `timeout`（pytest-timeout）只是兜底：它在 Windows 上会结束整个测试进程，可能卡住的调用都用上面的函数限时。

### 临时服务、模拟模型

- `start_postgres`、`start_redis` 运行 `node packages/lesson-kit/src/services/cli.ts … --json`，来源（`TEST_DATABASE_URL` / `TEST_REDIS_URL`、本机程序、Docker）、版本下限、密码、清理规则都见 [Node 版的 services](../lesson-kit/README.md#services临时的-postgresql-和-redis)。要用它们的课程在 `lesson.json` 写上 `services` 字段，`pnpm lesson test` 会在判题前检查来源、下载镜像，原因和办法先说清楚；判题里起不来时抛出 `ServiceUnavailableError`，说明让学习者运行 `pnpm lesson doctor`，完整原因在 `reason` 和异常的 notes 里。
- 一般放在 `scope="session"` 的夹具里，用 `with` 起停。服务起来要几秒（Docker 更久），课程的 pytest-timeout 兜底时限要覆盖第一条用例的准备阶段，或者在夹具上用 `@pytest.mark.timeout` 放宽。
- 先关掉自己的连接（连接池、客户端）再 `stop()`，原因见 Node 版的说明。
- `start_mock_llm()` 每次起一个独立实例、系统分配的端口。场景（用户消息里写 `[[scenario:名称]]`）和测试辅助接口（`/_mock/active`、`/_mock/requests`）见 `packages/mock-llm`。
- 看护进程（Node）靠标准输入得知判题进程还在：判题进程正常结束、被 Ctrl+C、被强制结束（包括 `kill -9`）时，它都会自己收尾。需要 PATH 上有 `node`。

### 子进程

- `start_python(["-m", "consumer"], cwd=target_dir(), ready=r"已就绪")` 用课程环境的 Python 起子进程，等输出里出现 `ready` 再返回。`ready` 是正则表达式，写得具体些：只写 `ready` 会匹配到报错调用栈里带 `ready` 的路径。
- 子进程自成一组（macOS / Linux 是新会话，Windows 是新进程组）：`stop()`、`kill()` 结束它和它起的所有后代进程（进程池、服务的工作进程）。判题结束、被 Ctrl+C、被课程命令结束时，没停的子进程也会被结束。
- 进程先退出了或等就绪超时时，以三段式说明失败；子进程以未处理的异常退出时，「实际」里是异常那一行和学习者代码里的位置。
- 总是设 `PYTHONUNBUFFERED=1`、`PYTHONUTF8=1`；`env` 里的值覆盖当前环境，值为 `None` 表示去掉这个变量。标准输入是空的；`run_python` 可以给 `input`。
- 输出由后台线程一直读：子进程打印再多也不会因为管道写满而卡住，每个流保留最后约 100 万个字符。

## 各平台

| 情况 | macOS / Linux | Windows |
| --- | --- | --- |
| `call_within` 超时 | 测试进程不受影响 | 相同 |
| `await_within` 发现事件循环被卡住 | 向主线程发 `SIGUSR1` 打断，卡在 `time.sleep`、`select`、锁上也能打断 | 用 `PyThreadState_SetAsyncExc` 打断，只能打断纯 Python 的循环；卡在 `time.sleep` 之类的 C 调用里时，要等 pytest-timeout 兜底（它在 Windows 上会结束整个测试进程） |
| `import_target` 超时 | 同上，用信号 | 同上，只能打断纯 Python 的循环 |
| `send_signal` | 原样发给子进程 | 没有等价的信号：`SIGINT` 换成 `CTRL_BREAK_EVENT`（子进程直接退出，不会抛 `KeyboardInterrupt`），其他信号等于强制结束。依赖「收到 SIGTERM 后从容退出」的判题要在课文里写明 Windows 上的表现 |
| 结束整组 | 向进程组发 `SIGKILL` | `taskkill /T /F` 结束进程树；子进程先退出后，它的孙进程不在树上，结束不到 |
| 判题进程被结束时的收尾 | 插件接 `SIGTERM`、`SIGHUP`，先结束子进程 | 课程命令用 `taskkill /T` 结束整棵树，子进程在树上，一起结束 |

- 本包占用 `SIGUSR1`（只在打断时用，平时处理函数什么都不做）；被测代码自己要用 `SIGUSR1` 时，已经装了别的处理函数的，本包不覆盖，改用 `PyThreadState_SetAsyncExc`。
- `PyThreadState_SetAsyncExc` 是 CPython 的接口，课程都用 CPython，不考虑其他实现。

## 开发

```bash
cd packages/lesson-kit-py
uv run pytest            # 本包的测试：会真的起 PostgreSQL、Redis（来源规则同 Node 版）和模拟模型
uv run mypy              # strict 模式，检查 src 和 tests
uv run ruff check && uv run ruff format --check
```

`pnpm lint:py` 也会检查本包（ruff 和 mypy）；线上检查在 `unit` 任务里运行本包的测试。
