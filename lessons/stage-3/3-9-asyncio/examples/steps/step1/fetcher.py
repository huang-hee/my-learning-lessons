"""「动手写」第 1 步改完的样子：TaskGroup + Semaphore 并发抓取，结果按输入顺序返回。

还没有超时和错误处理，parse 仍在事件循环里直接调用。
在课程目录 lessons/stage-3/3-9-asyncio 下判题：
    LESSON_TARGET=examples/steps/step1 uv run pytest tests
"""

import asyncio
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from enum import StrEnum

import httpx


# region result-types
class FailureReason(StrEnum):
    """请求失败的原因，调用方可以按原因决定要不要重试。"""

    TIMEOUT = "timeout"  # 整个请求超过了 timeout 秒，或 httpx 客户端自己的超时先到
    HTTP_STATUS = "http_status"  # 服务端返回的不是 2xx，如 404、500
    CONNECTION = "connection"  # 没拿到完整可用的响应：地址写错、连不上、中途断开、响应体解不开


@dataclass(frozen=True, slots=True)
class Fetched[T]:
    url: str
    status: int
    value: T  # parse(响应体) 的结果


@dataclass(frozen=True, slots=True)
class Failed:
    url: str
    reason: FailureReason
    detail: str


type FetchResult[T] = Fetched[T] | Failed
# endregion result-types


# region fetch-all
async def fetch_all[T](
    client: httpx.AsyncClient,
    urls: Sequence[str],
    parse: Callable[[bytes], T],
    *,
    limit: int,
    timeout: float,
) -> list[FetchResult[T]]:
    """并发抓取 urls，返回与 urls 一一对应的结果。"""
    if limit < 1:
        raise ValueError("limit 至少为 1")

    # 信号量就是「最多 limit 个人同时进门」：进门前 acquire，出门时 release
    semaphore = asyncio.Semaphore(limit)

    async def fetch_one(url: str) -> FetchResult[T]:
        async with semaphore:
            response = await client.get(url)
        return Fetched(url, response.status_code, parse(response.content))

    # TaskGroup 退出前会等所有子任务结束；外面取消 fetch_all 时，它会先取消全部子任务、
    # 等它们都清理完，再把取消传出去，不会留下没人等待的任务
    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(fetch_one(url)) for url in urls]

    # 按创建顺序取结果，而不是按完成顺序，所以结果与输入一一对应
    return [task.result() for task in tasks]


# endregion fetch-all
