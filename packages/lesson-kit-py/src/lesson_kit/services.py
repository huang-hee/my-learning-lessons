"""临时的 PostgreSQL 和 Redis：调用 Node 版 @mll/lesson-kit/services 的命令行，
行为和 Node 判题完全一致。

来源（环境变量、本机程序、Docker）、版本下限、密码、清理规则
见 packages/lesson-kit/README.md 的 services 一节。
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from types import TracebackType
from typing import Literal, Self

from lesson_kit._errors import LessonKitError, ServiceUnavailableError, explain
from lesson_kit._node import NodeChild
from lesson_kit._repo import repo_root

type ServiceSource = Literal["env", "local", "docker"]

# 等服务就绪的最长时间（秒），覆盖本机实例 30 秒、Docker 容器 120 秒，给线上慢的机器留了余量。
# 和 Node 版的 SERVICE_HOOK_TIMEOUT_MS 相同；不含第一次下载镜像（课程命令在判题之前就下载好）
SERVICE_STARTUP_TIMEOUT = 180.0


class _Service:
    def __init__(
        self,
        kind: Literal["postgres", "redis"],
        sources: Sequence[ServiceSource] | None,
        startup_timeout: float | None,
    ) -> None:
        cli = repo_root() / "packages" / "lesson-kit" / "src" / "services" / "cli.ts"
        args = [str(cli), kind, "--json"]
        if sources is not None:
            args += ["--sources", ",".join(sources)]
        if startup_timeout is not None:
            args += ["--startup-timeout", str(round(startup_timeout * 1000))]
        self._child = NodeChild(args)
        first = self._child.first_line(SERVICE_STARTUP_TIMEOUT)
        if first is None or "url" not in first:
            self._child.stop()
            if first is not None and isinstance(first.get("error"), str):
                raise ServiceUnavailableError(kind, first["error"], list(first.get("attempts", [])))
            raise LessonKitError(
                explain(
                    f"临时的 {kind} 没能启动",
                    expected=f"{SERVICE_STARTUP_TIMEOUT:g} 秒内就绪",
                    actual=self._child.stderr_tail[-300:] or "看护进程没有输出就退出了",
                )
            )
        # 连接地址，带着随机密码；直接用它连接，不要拆开另拼
        self.url: str = first["url"]
        # 实际用的来源、服务端版本（如 18.6）、程序目录或容器名（密码已隐去）
        self.source: ServiceSource = first["source"]
        self.version: str = first["version"]
        self.detail: str = first["detail"]
        # 看护进程的进程号
        self.pid = self._child.pid

    def stop(self) -> None:
        """结束并清理（进程、容器、临时目录、本次建的库）；可以重复调用。先关掉自己的连接再调用。"""
        self._child.stop()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.stop()


@dataclass(frozen=True)
class Database:
    """PostgresService.create_database 建出的库，用 with 时退出块就删掉。"""

    name: str
    url: str
    _service: "PostgresService" = field(repr=False)

    def drop(self) -> None:
        self._service._child.request("dropDatabase", name=self.name)

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.drop()


class PostgresService(_Service):
    def create_database(self) -> Database:
        """新建一个空库（名字随机），一条用例要一个全新的库时用。判题结束时没删的也会被删掉。"""
        reply = self._child.request("createDatabase")
        return Database(str(reply["name"]), str(reply["url"]), self)


class RedisService(_Service):
    def flush(self) -> None:
        """清空本次的数据（外部地址时只清空占用的那个编号库）。"""
        self._child.request("flush")


def start_postgres(
    *, sources: Sequence[ServiceSource] | None = None, startup_timeout: float | None = None
) -> PostgresService:
    """起一个临时的 PostgreSQL，返回时已经就绪。

    sources 只用这些来源，按顺序尝试，默认 env、local、docker；startup_timeout 是等就绪的秒数，
    默认本机 30 秒、Docker 120 秒。都没有可用来源时抛出 ServiceUnavailableError。
    判题结束、被 Ctrl+C 或被结束时，没 stop 的也会被清理。
    """
    return PostgresService("postgres", sources, startup_timeout)


def start_redis(
    *, sources: Sequence[ServiceSource] | None = None, startup_timeout: float | None = None
) -> RedisService:
    """起一个临时的 Redis，参数同 start_postgres。"""
    return RedisService("redis", sources, startup_timeout)
