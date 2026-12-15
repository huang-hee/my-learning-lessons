"""3.9 判题：可取消的并发抓取器。每个测试的 docstring 第一行就是判题输出里的要求。"""

import asyncio
import time
from collections.abc import Coroutine
from contextlib import suppress
from pathlib import Path
from types import ModuleType
from typing import Any

import httpx

from lesson_support import LocalServer


def explain(note: str, *, expected: object, actual: object) -> str:
    """失败说明统一写成三行：说明、期望、实际，判题输出会分别展示。"""
    return f"{note}\n期望：{expected}\n实际：{actual}"


def body_text(body: bytes) -> str:
    return body.decode()


# 正确的实现在 1 秒内就能返回，留出余量
FETCH_LIMIT = 2.5


async def fetch_all_within(fetcher: ModuleType, *args: object, **kwargs: object) -> list[object]:
    """调用 fetch_all，最多等 FETCH_LIMIT 秒。

    卡住的写法在这里就判为不通过并给出说明，而不是等 pytest-timeout：
    它在 Windows 上超时会结束整个测试进程，所有用例都没有结果。
    """
    limit_scope = asyncio.timeout(FETCH_LIMIT)
    try:
        async with limit_scope:
            return await fetcher.fetch_all(*args, **kwargs)
    except TimeoutError:
        # 只有这里的时限到了才是「没有返回」；否则是 fetch_all 自己把 TimeoutError 抛了出来
        if limit_scope.expired():
            raise AssertionError(
                explain(
                    f"fetch_all 超过 {FETCH_LIMIT} 秒还没返回：可能有请求一直在等，没有超时控制",
                    expected=f"{FETCH_LIMIT} 秒内返回",
                    actual="一直没有返回",
                )
            ) from None
        raise AssertionError(
            explain(
                "请求超时要在请求里转成 Failed(TIMEOUT)，不能把 TimeoutError 抛出 fetch_all",
                expected="超时的请求得到 Failed，其余照常返回",
                actual="fetch_all 抛出了 TimeoutError",
            )
        ) from None


def learner_tasks(
    tasks: list[asyncio.Task[object]], fetcher: ModuleType
) -> list[asyncio.Task[object]]:
    """只留下协程定义在学习者代码目录里的任务。"""
    directory = Path(str(fetcher.__file__)).resolve().parent

    def defined_there(task: asyncio.Task[object]) -> bool:
        code = getattr(task.get_coro(), "cr_code", None)
        return code is not None and Path(code.co_filename).resolve().is_relative_to(directory)

    return [task for task in tasks if defined_there(task)]


def describe(result: object) -> str:
    reason = getattr(result, "reason", None)
    return f"{type(result).__name__}({reason})" if reason is not None else type(result).__name__


async def test_limit(fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient) -> None:
    """同时进行的请求数不超过上限"""
    urls = [server.url(f"/delay/150?n={index}") for index in range(9)]
    await fetch_all_within(fetcher, client, urls, body_text, limit=3, timeout=5)
    assert server.max_active <= 3, explain(
        "limit=3 时，服务端同一时刻最多只应收到 3 个请求",
        expected="不超过 3 个",
        actual=f"同一时刻有 {server.max_active} 个",
    )


async def test_concurrent(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """请求会并发进行，能用满上限，而不是一个接一个"""
    urls = [server.url(f"/delay/200?n={index}") for index in range(6)]
    started = time.perf_counter()
    await fetch_all_within(fetcher, client, urls, body_text, limit=3, timeout=5)
    elapsed = time.perf_counter() - started
    assert server.max_active == 3, explain(
        "limit=3、6 个请求时，应该有 3 个请求同时进行",
        expected="同一时刻 3 个",
        actual=f"同一时刻最多 {server.max_active} 个",
    )
    assert elapsed < 1.0, explain(
        "6 个各要 0.2 秒的请求、3 个一批，大约 0.4 秒就能完成",
        expected="1 秒以内",
        actual=f"{elapsed:.2f} 秒",
    )


async def test_order(fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient) -> None:
    """结果顺序与输入顺序一致，不受完成先后影响"""
    # 越靠前的请求越慢，完成顺序正好和输入顺序相反
    paths = [f"/delay/{delay}?n={index}" for index, delay in enumerate([300, 200, 100, 0])]
    results = await fetch_all_within(
        fetcher, client, [server.url(path) for path in paths], body_text, limit=4, timeout=5
    )
    values = [getattr(result, "value", describe(result)) for result in results]
    assert values == paths, explain(
        "第 i 个结果应该对应第 i 个地址",
        expected=paths,
        actual=values,
    )


async def test_isolation(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """单个请求超时或失败不影响其他请求"""
    urls = [
        server.url("/delay/50?n=0"),
        server.url("/status/500"),
        server.url("/hang"),
        server.url("/close"),
        server.url("/delay/50?n=4"),
    ]
    results = await fetch_all_within(fetcher, client, urls, body_text, limit=5, timeout=0.5)
    assert len(results) == len(urls), explain(
        "每个地址都应该有一个结果，失败的也算",
        expected=f"{len(urls)} 个结果",
        actual=f"{len(results)} 个结果",
    )
    kinds = [type(result).__name__ for result in results]
    expected = ["Fetched", "Failed", "Failed", "Failed", "Fetched"]
    assert kinds == expected, explain(
        "失败的请求得到 Failed，其余请求照常成功",
        expected=expected,
        actual=kinds,
    )


async def test_reasons(fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient) -> None:
    """失败原因可区分：超时、HTTP 错误状态、连接失败"""
    reason = fetcher.FailureReason
    urls = [server.url("/hang"), server.url("/status/503"), server.url("/close")]
    results = await fetch_all_within(fetcher, client, urls, body_text, limit=3, timeout=0.5)
    actual = [getattr(result, "reason", describe(result)) for result in results]
    expected = [reason.TIMEOUT, reason.HTTP_STATUS, reason.CONNECTION]
    assert actual == expected, explain(
        "依次是：一直不响应、返回 503、连接被服务端直接断开",
        expected=[str(item) for item in expected],
        actual=[str(item) for item in actual],
    )


async def test_total_timeout(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """超时限制的是整个请求的总时长，服务端一点点发数据也会超时"""
    # 服务端每 50 毫秒发 1 个字节，持续 3 秒：每一次读取都不慢，但整个请求很慢
    started = time.perf_counter()
    results = await fetch_all_within(
        fetcher, client, [server.url("/drip/3000")], body_text, limit=1, timeout=0.5
    )
    elapsed = time.perf_counter() - started
    actual = getattr(results[0], "reason", describe(results[0]))
    assert actual == fetcher.FailureReason.TIMEOUT, explain(
        "timeout=0.5 时，这个要 3 秒才能读完的请求应该判为超时",
        expected=str(fetcher.FailureReason.TIMEOUT),
        actual=str(actual),
    )
    assert elapsed < 1.5, explain(
        "超时后应该立刻放弃这个请求",
        expected="1.5 秒以内返回",
        actual=f"{elapsed:.2f} 秒",
    )


async def test_cancel(fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient) -> None:
    """整体取消时所有进行中的请求都被取消并完成清理，不留下未等待的任务"""
    urls = [server.url(f"/hang?n={index}") for index in range(6)]
    before = asyncio.all_tasks()
    # 记下 fetch_all 运行期间新建的任务，取消后逐个检查它们是不是真的被取消了
    created: list[asyncio.Task[object]] = []
    loop = asyncio.get_running_loop()
    original_factory = loop.get_task_factory()

    def recording_factory(
        loop: asyncio.AbstractEventLoop, coro: Coroutine[object, object, object], **kwargs: Any
    ) -> asyncio.Task[object]:
        task = asyncio.Task(coro, loop=loop, **kwargs)
        created.append(task)
        return task

    loop.set_task_factory(recording_factory)
    try:
        task = asyncio.create_task(fetcher.fetch_all(client, urls, body_text, limit=3, timeout=30))
        await server.wait_until(lambda: server.active == 3, timeout=3)
    finally:
        loop.set_task_factory(original_factory)
    assert server.active == 3, explain(
        "取消前应该已有 3 个请求在进行",
        expected="3 个",
        actual=f"{server.active} 个",
    )

    # 只检查取消这一刻还没结束的子任务：在这之前就正常做完的（如把地址放进队列的生产者）不算
    running = [
        child for child in learner_tasks(created, fetcher) if child is not task and not child.done()
    ]
    task.cancel()
    done, _ = await asyncio.wait({task}, timeout=FETCH_LIMIT)
    assert done, explain(
        "取消后 fetch_all 应该很快结束",
        expected=f"{FETCH_LIMIT} 秒内结束",
        actual="一直没有结束，取消可能被吞掉了",
    )
    if task.cancelled():
        outcome = "抛出 CancelledError"
    elif task.exception() is not None:
        outcome = f"抛出了 {type(task.exception()).__name__}"
    else:
        outcome = "正常返回了结果"
    assert task.cancelled(), explain(
        "fetch_all 被取消后应该把取消传出来，不能吞掉 CancelledError",
        expected="抛出 CancelledError",
        actual=outcome,
    )

    # 子任务吞掉取消后会正常结束：外层照样抛 CancelledError，但这个请求被当成「完成」了。
    # 只看学习者代码里创建的协程，httpx 等库内部的任务不算
    swallowed = [child for child in running if not child.cancelled()]
    assert not swallowed, explain(
        "取消时，进行中和还没开始的请求都应该被取消，不能吞掉 CancelledError 再正常结束",
        expected="子任务都是被取消的",
        actual=f"有 {len(swallowed)} 个子任务没有被取消，正常结束了",
    )

    leftover = asyncio.all_tasks() - before - {asyncio.current_task()}
    assert not leftover, explain(
        "fetch_all 结束时，它创建的任务都应该已经结束",
        expected="没有剩下的任务",
        actual=f"还有 {len(leftover)} 个任务没结束",
    )

    await server.wait_until(lambda: server.active == 0, timeout=1)
    assert server.active == 0, explain(
        "取消后，进行中的请求都应该断开连接",
        expected="服务端没有进行中的请求",
        actual=f"还有 {server.active} 个请求没断开",
    )


async def test_blocking(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """阻塞调用不能卡住事件循环"""

    def slow_parse(body: bytes) -> str:
        time.sleep(0.3)  # 模拟很慢的同步解析
        return body.decode()

    gaps: list[float] = []

    async def heartbeat() -> None:
        last = time.perf_counter()
        while True:
            await asyncio.sleep(0.01)
            now = time.perf_counter()
            gaps.append(now - last)
            last = now

    beating = asyncio.create_task(heartbeat())
    try:
        urls = [server.url(f"/delay/0?n={index}") for index in range(3)]
        results = await fetch_all_within(fetcher, client, urls, slow_parse, limit=3, timeout=5)
    finally:
        beating.cancel()
        # 取消之后也要等它真正结束，不留下没人等待的任务
        with suppress(asyncio.CancelledError):
            await beating

    longest = max(gaps, default=0.0)
    assert longest < 0.15, explain(
        "parse 是会阻塞 0.3 秒的同步函数，要放到线程里执行，事件循环不能被它卡住",
        expected="事件循环最长停顿小于 0.15 秒",
        actual=f"停顿了 {longest:.2f} 秒",
    )
    values = [getattr(result, "value", describe(result)) for result in results]
    assert values == [f"/delay/0?n={index}" for index in range(3)], explain(
        "parse 的返回值应该放进结果的 value",
        expected=[f"/delay/0?n={index}" for index in range(3)],
        actual=values,
    )
