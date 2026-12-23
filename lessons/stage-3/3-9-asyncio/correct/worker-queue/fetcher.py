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

    queue = asyncio.Queue()
    for item in enumerate(urls):
        queue.put_nowait(item)
    results = [None] * len(urls)

    async def parse_one(index, response):
        value = await asyncio.to_thread(parse, response.content)
        results[index] = Fetched(urls[index], response.status_code, value)

    async with asyncio.TaskGroup() as group:

        async def worker():
            while not queue.empty():
                index, url = queue.get_nowait()
                response = await _request(client, url, timeout)
                if isinstance(response, Failed):
                    results[index] = response
                else:
                    group.create_task(parse_one(index, response))

        for _ in range(min(limit, len(urls))):
            group.create_task(worker())
    return results


async def _request(client: httpx.AsyncClient, url: str, timeout: float) -> httpx.Response | Failed:
    """发一个请求并读完响应体；失败时返回 Failed，而不是抛异常影响其他请求。"""
    # 一个 except 里再分原因；CancelledError 不继承 Exception，不会被接住
    try:
        response = await asyncio.wait_for(client.get(url), timeout)
        if not response.is_success:
            return Failed(url, FailureReason.HTTP_STATUS, str(response.status_code))
        return response
    except Exception as error:
        slow = isinstance(error, (TimeoutError, httpx.TimeoutException))
        return Failed(url, FailureReason.TIMEOUT if slow else FailureReason.CONNECTION, repr(error))
