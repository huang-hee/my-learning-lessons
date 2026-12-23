import asyncio
import logging
import signal
import socket
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from types import FrameType

import uvicorn

from agent_core.app import open_core
from agent_core.config import Config, ConfigError, load_config
from agent_core.db.database import open_database
from agent_core.db.instance_lock import (
    SECOND_INSTANCE_EXAMPLE,
    InstanceLockError,
    hold_instance_lock,
)
from agent_core.db.transaction import Database
from agent_core.runner.recovery import recover_unfinished_runs
from agent_core.web.server import create_http_app

logger = logging.getLogger("agent_core")

GRACEFUL_SHUTDOWN_SECONDS = 2
"""退出时最多等连接收尾这么久。读得极慢的客户端可能让最后一段数据迟迟写不出去，不能让它拖住退出。"""


class StartupError(Exception):
    """启动失败的原因，已经写成给人看的说明。"""


def main() -> int:
    # 日志写到标准错误：它按行刷新，输出到管道时也能立即看到；标准输出在管道里是攒满一块才写的。
    # 第三方库只输出警告以上：httpx 会把每次请求都记成 INFO
    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    logger.setLevel(logging.INFO)
    try:
        config = load_config()
        asyncio.run(serve(config))
    except (ConfigError, StartupError, InstanceLockError) as error:
        logger.error("%s", error)
        return 1
    except KeyboardInterrupt:
        # 还没开始处理请求时按了 Ctrl+C：asyncio.run 已经取消并收尾，不打印调用栈
        return 130
    return 0


# region 启动
async def serve(config: Config) -> None:
    """启动顺序：独占数据文件 → 打开数据库 → 监听端口 → 恢复 → 开始处理请求。

    退出顺序正好倒过来，由 with 块的嵌套保证：停止处理请求 → 停下所有任务、关闭模型连接池
    → 关闭端口 → 关闭数据库 → 释放数据文件。
    """
    # 先独占数据文件再打开它：误用同一个数据文件的第二个实例，在碰到任何数据之前就退出
    with hold_instance_lock(config.db_path), opened_database(config.db_path) as db:
        # 先占住端口再恢复：端口被占用时直接退出，不会去改任何任务。
        # 端口在这之后已经开始排队接收连接，但要等下面 serve() 才处理，所以恢复一定先于任何请求完成
        with listening_socket(config) as sock:
            async with open_core(config, db) as core:
                if (recovered := recover_unfinished_runs(db, core.events)) > 0:
                    logger.info(
                        "上次退出时有 %d 个任务未结束，已标记为 server_restarted", recovered
                    )
                port = sock.getsockname()[1]
                logger.info("Agent 服务已启动：http://%s:%d", config.host, port)
                server = AgentServer(
                    uvicorn.Config(
                        create_http_app(core),
                        lifespan="off",
                        log_level="warning",
                        access_log=False,
                        timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_SECONDS,
                    ),
                    on_shutdown=core.bus.close,
                )
                # 服务退出时 uvicorn 会恢复原来的信号处理。同一个信号可能稍后再来一次
                # （见 AgentServer），那时收尾已经开始，不该再被它打断、变成非 0 的退出码，
                # 所以让「原来的处理」是忽略
                for sig in (signal.SIGINT, signal.SIGTERM):
                    signal.signal(sig, signal.SIG_IGN)
                await server.serve(sockets=[sock])


@contextmanager
def opened_database(path: str) -> Iterator[Database]:
    try:
        db = open_database(path)
    except (sqlite3.Error, OSError) as error:
        raise StartupError(
            f"无法打开数据文件 {path}：{error}。"
            "请确认 DB_PATH 指向一个文件（不是目录）、所在目录可写。"
        ) from error
    try:
        yield db
    finally:
        db.close()


@contextmanager
def listening_socket(config: Config) -> Iterator[socket.socket]:
    try:
        # 按地址决定 IPv4 还是 IPv6：create_server 默认只用 IPv4，HOST=::1 时会失败
        family = socket.getaddrinfo(config.host, config.port, type=socket.SOCK_STREAM)[0][0]
        sock = socket.create_server((config.host, config.port), family=family)
    except OSError as error:
        raise StartupError(
            f"无法监听 {config.host}:{config.port}：{error}。端口被占用时，另开一个实例要换一个端口"
            "并指定另一个数据文件（同一个数据文件同时只能有一个实例），"
            f"如 {SECOND_INSTANCE_EXAMPLE}"
        ) from error
    with sock:
        yield sock


# endregion 启动


# region 退出
class AgentServer(uvicorn.Server):
    """收到 SIGTERM / SIGINT：停止接收新连接 → 结束所有事件流 → 等连接收尾 → 退出。

    uvicorn 自己会停止监听、等连接收尾，但事件流不会自己结束，要在它开始等待之前先结束掉，
    否则会一直等到 timeout_graceful_shutdown。未结束的任务不在这里改状态，下次启动时统一处理。
    """

    def __init__(self, config: uvicorn.Config, on_shutdown: Callable[[], None]) -> None:
        super().__init__(config)
        self._on_shutdown = on_shutdown
        self._loop: asyncio.AbstractEventLoop | None = None

    async def serve(self, sockets: list[socket.socket] | None = None) -> None:
        self._loop = asyncio.get_running_loop()
        await super().serve(sockets)

    def handle_exit(self, sig: int, frame: FrameType | None) -> None:
        """信号处理函数：在主线程里两条字节码之间被调用，可能打断事件循环里任何一段代码。

        - 只做最少的事：标记要退出，再把真正的收尾排进事件循环
          （call_soon_threadsafe 会唤醒正在等待的循环）。
          这里不打日志：日志正写到一半时再来一个信号，会在同一个流上重入出错。
        - 同一个信号可能到两次：契约测试把信号发给整个进程组，uv run 又会把它转发给服务进程。
          uvicorn 默认把第二次 SIGINT 当作强制退出、跳过收尾，这里只处理第一次。
        - 不调用父类：父类会记下信号，在 serve() 结束时重新触发它，
          进程就以信号结束，跳过后面 with 块的收尾。
        """
        if self.should_exit or self._loop is None:
            self.should_exit = True
            return
        self.should_exit = True
        self._loop.call_soon_threadsafe(self._begin_shutdown)

    def _begin_shutdown(self) -> None:
        logger.info("收到退出信号，正在退出")
        # 1. 停止接收新连接（uvicorn 稍后还会再关一次，重复关闭没有影响）
        for server in getattr(self, "servers", []):
            server.close()
        # 2. 结束所有事件流，连接随之关闭
        self._on_shutdown()


# endregion 退出
