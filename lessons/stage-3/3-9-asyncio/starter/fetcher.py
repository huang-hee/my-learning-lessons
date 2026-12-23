"""可取消的并发抓取器。

fetch_all 同时抓取一组地址：同时进行的请求不超过 limit 个，单个请求有总时长限制，
某个请求失败（超时、错误状态码、连接失败）不影响其他请求，结果按输入顺序返回；
整体被取消时，进行中的请求全部取消并清理干净。
"""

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


# region starter-fetch-all
async def fetch_all[T](
    client: httpx.AsyncClient,
    urls: Sequence[str],
    parse: Callable[[bytes], T],
    *,
    limit: int,
    timeout: float,
) -> list[FetchResult[T]]:
    """并发抓取 urls，返回与 urls 一一对应的结果。

    parse 是同步函数，可能很慢（比如解析大文档），不能直接在事件循环里调用。
    """
    # 起始版本：一个接一个地抓，没有并发、没有超时，任何一个请求出错都会让整体失败。
    # 按课文「动手写」改成：
    # 1. 用 asyncio.TaskGroup 同时发起请求，用 asyncio.Semaphore 把同时进行的请求限制在 limit 个；
    # 2. 结果按输入顺序返回；
    # 3. 用 asyncio.timeout 限制单个请求的总时长（排队等名额的时间不算），
    #    超时、错误状态码、连接失败分别返回 Failed；
    # 4. 用 asyncio.to_thread 执行 parse，这时已经让出请求名额；
    # 5. 整体被取消时，进行中的请求都要被取消，不能吞掉 CancelledError；
    # 6. parse 抛出异常时，取消其余请求，把异常传给调用方（TaskGroup 就是这样做的）。
    results: list[FetchResult[T]] = []
    for url in urls:
        response = await client.get(url)
        results.append(Fetched(url, response.status_code, parse(response.content)))
    return results


# endregion starter-fetch-all
