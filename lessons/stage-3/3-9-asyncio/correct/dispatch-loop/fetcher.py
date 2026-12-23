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

    waiting = list(enumerate(urls))[::-1]
    results: list = [None] * len(urls)
    fetching: dict = {}
    parsing: dict = {}

    async def settle(index, url, response):
        results[index] = Fetched(
            url, response.status_code, await asyncio.to_thread(parse, response.content)
        )

    try:
        while waiting or fetching or parsing:
            while waiting and len(fetching) < limit:
                index, url = waiting.pop()
                fetching[asyncio.create_task(_request(client, url, timeout))] = (index, url)
            done, _ = await asyncio.wait([*fetching, *parsing], return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                if task in parsing:
                    del parsing[task]
                    task.result()
                    continue
                index, url = fetching.pop(task)
                response = task.result()
                if isinstance(response, Failed):
                    results[index] = response
                else:
                    parsing[asyncio.create_task(settle(index, url, response))] = index
        return results
    finally:
        rest = [*fetching, *parsing]
        for task in rest:
            task.cancel()
        await asyncio.gather(*rest, return_exceptions=True)


async def _request(client: httpx.AsyncClient, url: str, timeout: float) -> httpx.Response | Failed:
    """发一个请求并读完响应体；失败时返回 Failed，而不是抛异常影响其他请求。"""
    try:
        # asyncio.timeout 限制的是整个请求（连接、等待、读完响应体）的总时长；
        # httpx 自己的 timeout 只限制每一步，服务端慢慢地一点点发数据时永远不会触发
        async with asyncio.timeout(timeout):
            response = await client.get(url)
        response.raise_for_status()
        return response
    except TimeoutError:
        return Failed(url, FailureReason.TIMEOUT, f"超过 {timeout} 秒没有完成")
    except httpx.TimeoutException as error:
        # client 自己的超时比 timeout 先到
        return Failed(url, FailureReason.TIMEOUT, f"httpx 超时（{type(error).__name__}）")
    except httpx.HTTPStatusError as error:
        return Failed(url, FailureReason.HTTP_STATUS, f"服务端返回 {error.response.status_code}")
    except Exception as error:
        # 连不上、中途断开、响应体解不开、地址写错，各抛各的异常，写错的地址甚至不抛 httpx 的异常。
        # try 里只有这一个请求，所以不管抛了什么，都只算这个地址失败
        return Failed(url, FailureReason.CONNECTION, f"{type(error).__name__}: {error}")
    # CancelledError 不继承 Exception，上面接不住它，会原样传出去。
    # 不要改成 except: 或 except BaseException，也不要单独接住它，吞掉的位置不同，后果不同：
    # - 写在 timeout 块里面：asyncio.timeout 靠抛 CancelledError 实现，吞掉后不再报 TimeoutError，
    #   超时失灵；吞掉后还接着重试的话，请求就停不下来；
    # - 写在这里（timeout 块外面）：超时照常，但外面取消 fetch_all 时，
    #   这个请求会返回一个 Failed，被当成正常结束，而不是被取消
