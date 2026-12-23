"""可取消的并发抓取器。

fetch_all 同时抓取一组地址：同时进行的请求不超过 limit 个，单个请求有总时长限制，
某个请求失败（超时、错误状态码、连接失败）不影响其他请求，结果按输入顺序返回；
整体被取消时，进行中的请求全部取消并清理干净。
"""

import asyncio
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from enum import StrEnum

import httpx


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


async def fetch_all[T](
    client: httpx.AsyncClient,
    urls: Sequence[str],
    parse: Callable[[bytes], T],
    *,
    limit: int,
    timeout: float,
) -> list[FetchResult[T]]:
    """并发抓取 urls，返回与 urls 一一对应的结果。

    parse 是同步函数，可能很慢（比如解析大文档），会放到线程里执行，不占用事件循环。
    parse 自己抛出的异常不会变成 Failed：TaskGroup 会取消其余请求，
    把异常包在 ExceptionGroup 里抛出。
    """
    if limit < 1:
        raise ValueError("limit 至少为 1")

    class Batch:
        def __init__(self) -> None:
            self.gate = asyncio.BoundedSemaphore(limit)
            self.results: dict[int, FetchResult[T]] = {}

        async def one(self, index: int, url: str) -> None:
            loop = asyncio.get_running_loop()
            async with self.gate:
                try:
                    async with asyncio.timeout_at(loop.time() + timeout):
                        async with client.stream("GET", url) as response:
                            body = b"".join([chunk async for chunk in response.aiter_bytes()])
                except (TimeoutError, httpx.TimeoutException):
                    self.results[index] = Failed(url, FailureReason.TIMEOUT, "超时")
                    return
                except Exception as error:
                    self.results[index] = Failed(url, FailureReason.CONNECTION, repr(error))
                    return
            if response.status_code // 100 != 2:
                self.results[index] = Failed(
                    url, FailureReason.HTTP_STATUS, str(response.status_code)
                )
                return
            value = await asyncio.get_running_loop().run_in_executor(None, parse, body)
            self.results[index] = Fetched(url, response.status_code, value)

    batch = Batch()
    async with asyncio.TaskGroup() as group:
        for index, url in enumerate(urls):
            group.create_task(batch.one(index, url), name=f"fetch-{index}")
    return [batch.results[index] for index in range(len(urls))]
