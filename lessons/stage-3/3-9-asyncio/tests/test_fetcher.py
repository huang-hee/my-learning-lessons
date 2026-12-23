"""3.9 判题：可取消的并发抓取器。每个测试的 docstring 第一行就是判题输出里的要求。"""

import asyncio
import threading
import time
from collections.abc import Coroutine
from pathlib import Path
from traceback import extract_tb
from types import ModuleType
from typing import Any

import httpx
from lesson_kit import explain

from lesson_support import LocalServer


def body_text(body: bytes) -> str:
    return body.decode()


# 正确的实现在 1 秒内就能返回，留出余量
FETCH_LIMIT = 2.5


def leaves(group: BaseExceptionGroup[BaseException]) -> list[BaseException]:
    """拆开嵌套的异常组，得到里面的每个异常。"""
    found: list[BaseException] = []
    for error in group.exceptions:
        found += leaves(error) if isinstance(error, BaseExceptionGroup) else [error]
    return found


def located(error: BaseException, fetcher: ModuleType) -> str:
    """异常的类型和原文，带上它经过学习者代码的哪一行。"""
    source = Path(str(fetcher.__file__)).resolve()
    lines = [
        frame.lineno
        for frame in extract_tb(error.__traceback__)
        if Path(frame.filename).resolve() == source
    ]
    text = f"{type(error).__name__}: {error}"
    return f"{text}（{source.name} 第 {lines[-1]} 行）" if lines else text


def from_request(error: BaseException) -> bool:
    """异常是不是从 httpx 里抛出来的，也就是这个地址的请求失败了。"""
    library = Path(httpx.__file__).resolve().parent
    return any(
        Path(frame.filename).resolve().is_relative_to(library)
        for frame in extract_tb(error.__traceback__)
    )


async def fetch_all_within(
    fetcher: ModuleType,
    *args: object,
    seconds: float = FETCH_LIMIT,
    stuck: str = "可能有请求一直在等，没有超时控制",
    about: str = "",
    **kwargs: object,
) -> list[object]:
    """调用 fetch_all，最多等 seconds 秒；stuck 说明没返回的可能原因，about 说明这组地址特别在哪里。

    卡住的写法在这里就判为不通过并给出说明，而不是等 pytest-timeout：
    它在 Windows 上超时会结束整个测试进程，所有用例都没有结果。
    """
    limit_scope = asyncio.timeout(seconds)
    try:
        async with limit_scope:
            results: list[object] | None = await fetcher.fetch_all(*args, **kwargs)
    except TimeoutError:
        # 只有这里的时限到了才是「没有返回」；否则是 fetch_all 自己把 TimeoutError 抛了出来
        if limit_scope.expired():
            raise AssertionError(
                explain(
                    f"fetch_all 超过 {seconds:g} 秒还没返回：{stuck}",
                    expected=f"{seconds:g} 秒内返回",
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
    except Exception as error:
        grouped = isinstance(error, ExceptionGroup)
        errors = leaves(error) if isinstance(error, ExceptionGroup) else [error]
        if any(from_request(each) for each in errors):
            note = "请求失败没有变成 Failed，异常抛出了 fetch_all，其他地址的结果也没有了"
        elif grouped:
            note = "fetch_all 抛出了 ExceptionGroup：有任务失败，其余任务也跟着被取消"
        else:
            raise  # 学习者代码自己的错误，判题工具会指出是哪一行
        raise AssertionError(
            explain(
                f"{about}{note}",
                expected="每个地址都有一个结果",
                actual=("ExceptionGroup 里面是 " if grouped else "抛出了 ")
                + "；".join(located(each, fetcher) for each in errors),
            )
        ) from None
    assert results is not None, explain(
        "fetch_all 要返回结果列表",
        expected="与 urls 一一对应的列表",
        actual="返回了 None，可能漏写了 return",
    )
    return results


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
    """结果的类型和失败原因。代码写错抛出的异常也会变成 Failed，看 detail 才知道。"""
    reason = getattr(result, "reason", None)
    if reason is None:
        return type(result).__name__
    detail = " ".join(str(getattr(result, "detail", "")).split())
    if len(detail) > 100:
        detail = detail[:99] + "…"
    return f"{type(result).__name__}({reason}{f'，detail：{detail}' if detail else ''})"


def describe_kinds(results: list[object], expected: list[str]) -> list[str]:
    """类型符合预期的只写类型名，不符合的写全。"""
    if len(results) != len(expected):
        return [describe(result) for result in results]
    return [
        kind if type(result).__name__ == kind else describe(result)
        for result, kind in zip(results, expected, strict=True)
    ]


def check_received(server: LocalServer, count: int) -> None:
    """请求真的都发出去了，才谈得上限流和并发。"""
    assert server.received == count, explain(
        "每个地址都要向服务端发出一个请求",
        expected=f"服务端收到 {count} 个请求",
        actual=f"收到 {server.received} 个",
    )


async def test_limit(fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient) -> None:
    """同时进行的请求数不超过上限"""
    urls = [server.url(f"/delay/150?n={index}") for index in range(9)]
    await fetch_all_within(fetcher, client, urls, body_text, limit=3, timeout=5)
    check_received(server, 9)
    assert server.max_active <= 3, explain(
        "limit=3 时，服务端同一时刻最多只应收到 3 个请求",
        expected="不超过 3 个",
        actual=f"同一时刻有 {server.max_active} 个",
    )


async def test_concurrent(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """请求会并发进行，能用满上限，而不是一个接一个"""
    # 每个请求都要等服务端收到 3 个请求才得到响应：3 个同时在进行，才会有人返回
    together = [server.url(f"/until/3?n={index}") for index in range(3)]
    await fetch_all_within(
        fetcher,
        client,
        together,
        body_text,
        limit=3,
        timeout=30,
        stuck="limit=3 时 3 个请求没有同时发出，可能是一个接一个地发",
    )
    # 第 1 个请求要等第 3 个到了才返回：第 2 个一结束，就要用空出来的名额发第 3 个
    check_received(server, 3)
    received = server.received
    refill = [server.url(f"/until/{received + 3}"), server.url("/delay/0?n=1")]
    await fetch_all_within(
        fetcher,
        client,
        [*refill, server.url("/delay/0?n=2")],
        body_text,
        limit=2,
        timeout=30,
        stuck="limit=2 时第 2 个请求结束后，没有马上补上第 3 个，可能是一批全部结束才发下一批",
    )
    check_received(server, 6)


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
        server.url("/bad-gzip"),
        server.url("/delay/50?n=5"),
    ]
    results = await fetch_all_within(fetcher, client, urls, body_text, limit=6, timeout=1)
    assert len(results) == len(urls), explain(
        "每个地址都应该有一个结果，失败的也算",
        expected=f"{len(urls)} 个结果",
        actual=f"{len(results)} 个结果",
    )
    kinds = [type(result).__name__ for result in results]
    expected = ["Fetched", "Failed", "Failed", "Failed", "Failed", "Fetched"]
    assert kinds == expected, explain(
        "中间四个依次是返回 500、一直不响应、直接断开、响应体解不开，都应得到 Failed；其余照常成功",
        expected=expected,
        actual=describe_kinds(results, expected),
    )

    # 写错的地址在发出请求之前就失败，而且各抛各的异常，有的不是 httpx 的异常
    wrong = ["http://127.0.0.1:99999/", "http://xn--/", "http://[::1", "ftp://127.0.0.1/"]
    mixed = [server.url("/delay/50?n=0"), *wrong, server.url("/delay/50?n=5")]
    listed = "、".join(wrong)
    results = await fetch_all_within(
        fetcher,
        client,
        mixed,
        body_text,
        limit=6,
        timeout=1,
        about=f"这一组里有四个写错的地址：{listed}。",
    )
    kinds = [type(result).__name__ for result in results]
    assert kinds == expected, explain(
        f"中间四个地址写错了，依次是 {listed}，都应得到 Failed；其余照常成功",
        expected=expected,
        actual=describe_kinds(results, expected),
    )


async def test_reasons(fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient) -> None:
    """失败原因可区分：超时、HTTP 错误状态、连接失败"""
    reason = fetcher.FailureReason
    paths = ["/hang", "/status/503", "/status/302", "/close"]
    urls = [server.url(path) for path in paths]
    results = await fetch_all_within(fetcher, client, urls, body_text, limit=4, timeout=1)
    actual = [getattr(result, "reason", describe(result)) for result in results]
    expected = [reason.TIMEOUT, reason.HTTP_STATUS, reason.HTTP_STATUS, reason.CONNECTION]
    assert actual == expected, explain(
        "依次是：一直不响应、返回 503、返回 302（也不是 2xx）、连接被服务端直接断开",
        expected=[str(item) for item in expected],
        actual=[
            str(item) if item == want else describe(result)
            for item, want, result in zip(actual, expected, results, strict=True)
        ]
        if len(results) == len(expected)
        else [describe(result) for result in results],
    )


async def test_total_timeout(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """超时限制单个请求的总时长：一点点发数据也会超时，排队等名额的时间不算"""
    # 服务端每 50 毫秒发 1 个字节，持续 3 秒：每一次读取都不慢，但整个请求很慢
    results = await fetch_all_within(
        fetcher, client, [server.url("/drip/3000")], body_text, limit=1, timeout=0.5
    )
    actual = getattr(results[0], "reason", describe(results[0]))
    assert actual == fetcher.FailureReason.TIMEOUT, explain(
        "timeout=0.5 时，这个要 3 秒才能读完的请求应该判为超时",
        expected=str(fetcher.FailureReason.TIMEOUT),
        actual=describe(results[0]),
    )

    # 一个接一个地发 10 个各要 0.15 秒的请求，排在最后的要等 1.35 秒，比 timeout 长；
    # 每个请求自己只要 timeout 的八分之一，机器忙时也不会误判
    queued = [server.url(f"/delay/150?n={index}") for index in range(10)]
    results = await fetch_all_within(
        fetcher, client, queued, body_text, limit=1, timeout=1.2, seconds=20
    )
    timed_out = [index for index, result in enumerate(results) if hasattr(result, "reason")]
    assert not timed_out, explain(
        "limit=1、timeout=1.2，每个请求只要 0.15 秒：计时要从拿到名额开始，排队的时间不算",
        expected="10 个请求都成功",
        actual=f"第 {'、'.join(map(str, timed_out))} 个请求（从 0 数起）被判为失败，"
        f"其中第一个是 {describe(results[timed_out[0]])}",
    )


async def test_timeout_cancels(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """超时的请求会被真正取消：断开连接，让出名额，不会继续在后台占着上限"""
    before = asyncio.all_tasks()
    # 最后一个地址要等服务端只剩它一个请求才得到响应：前面两个超时后没有断开，它就等不到
    urls = [server.url("/hang?n=0"), server.url("/hang?n=1"), server.url("/alone")]
    results = await fetch_all_within(
        fetcher, client, urls, body_text, limit=1, timeout=1, seconds=7
    )
    # 先记下现状再下结论；没取消的请求留给用例结束时关闭的 client 收拾
    leftover = learner_tasks(list(asyncio.all_tasks() - before - {asyncio.current_task()}), fetcher)
    expected = ["Failed", "Failed", "Fetched"]
    if [type(result).__name__ for result in results] != expected:
        actual = f"{'、'.join(describe_kinds(results, expected))}，"
        if server.active:
            note = "超时后要断开；第 3 个请求进行时，服务端应该只有它一个"
            actual += f"服务端还有 {server.active} 个请求没断开，可能超时后只是不再等"
        else:
            note = "超时后让出名额，第 3 个请求这时才开始计时，应该成功"
            actual += "超时的请求都已经断开，问题不在取消"
            if results and getattr(results[-1], "reason", None) == fetcher.FailureReason.TIMEOUT:
                actual += (
                    "。可能是排队的时间也算进了第 3 个请求的超时，或者没有限流，三个请求同时发出"
                )
        raise AssertionError(
            explain(f"limit=1：前两个地址一直不响应，{note}", expected=expected, actual=actual)
        )
    await server.wait_until(lambda: server.active == 0, timeout=3)
    assert server.active == 0 and not leftover, explain(
        "fetch_all 返回时，超时的请求应该已经取消",
        expected="服务端没有进行中的请求，也没有剩下的任务",
        actual=f"服务端还有 {server.active} 个请求没断开，还有 {len(leftover)} 个任务在运行",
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
    alive = [child for child in running if not child.done()]
    assert not alive, explain(
        "fetch_all 结束时，它创建的任务都应该已经取消并且结束",
        expected="没有剩下的任务",
        actual=f"还有 {len(alive)} 个任务在运行，可能没有取消它们，或者取消后没有等它们结束",
    )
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


def contains_value_error(error: BaseException) -> bool:
    if isinstance(error, BaseExceptionGroup):
        return error.subgroup(ValueError) is not None
    return isinstance(error, ValueError)


async def test_parse_error(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """parse 抛出异常时取消其余请求，把异常传给调用方，不留下还在运行的任务"""

    def broken_parse(body: bytes) -> str:
        raise ValueError("判题用的解析失败")

    # 第 2 个地址等 3 个请求都到了才返回，所以解析失败的那一刻，另外两个一定正在进行
    urls = [server.url("/hang?n=0"), server.url("/until/3"), server.url("/hang?n=2")]
    before = asyncio.all_tasks()
    task = asyncio.create_task(fetcher.fetch_all(client, urls, broken_parse, limit=3, timeout=30))
    done, _ = await asyncio.wait({task}, timeout=FETCH_LIMIT)
    leftover = learner_tasks(
        list(asyncio.all_tasks() - before - {asyncio.current_task(), task}), fetcher
    )
    for each in [task, *leftover]:  # 先收拾干净再下结论，免得影响后面的用例
        each.cancel()
    await asyncio.wait([task, *leftover], timeout=1)

    assert done, explain(
        "一个地址解析失败后，fetch_all 应该取消其余两个一直不响应的请求，然后结束",
        expected=f"{FETCH_LIMIT} 秒内抛出异常",
        actual="一直没有结束，可能还在等其余的请求",
    )
    error = None if task.cancelled() else task.exception()
    assert error is not None and contains_value_error(error), explain(
        "parse 的异常要传给调用方，单独抛出或者装在 ExceptionGroup 里都可以",
        expected="抛出 parse 的 ValueError",
        actual="没有抛出异常" if error is None else f"抛出了 {type(error).__name__}: {error}",
    )
    assert not leftover, explain(
        "fetch_all 抛出异常时，其余的任务应该已经取消并且结束，不能留在后台",
        expected="没有剩下的任务",
        actual=f"还有 {len(leftover)} 个任务在运行",
    )
    await server.wait_until(lambda: server.active == 0, timeout=3)
    assert server.active == 0, explain(
        "其余的请求被取消后应该断开连接",
        expected="服务端没有进行中的请求",
        actual=f"还有 {server.active} 个请求没断开",
    )


async def check_loop_responsive(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """parse 执行期间，事件循环能处理别的回调。"""
    loop = asyncio.get_running_loop()
    loop_thread = threading.get_ident()
    ran_on_loop = threading.Event()
    no_reply = threading.Event()

    def slow_parse(body: bytes) -> str:
        if threading.get_ident() == loop_thread:
            # 同一线程不可能在 parse 返回前处理自己的回调，不必真的阻塞它。
            ran_on_loop.set()
        elif not no_reply.is_set():
            # 每次解析都单独等回执，避免复用上次的信号，或在解析结束后才检查。
            reply = threading.Event()
            loop.call_soon_threadsafe(reply.set)
            if not reply.wait(timeout=1):
                no_reply.set()
        return f"已解析 {body.decode()}"

    urls = [server.url(f"/delay/0?n={index}") for index in range(3)]
    results = await fetch_all_within(fetcher, client, urls, slow_parse, limit=3, timeout=5)
    assert not ran_on_loop.is_set() and not no_reply.is_set(), explain(
        "parse 可能阻塞，试试用 await asyncio.to_thread 把它交给工作线程",
        expected="解析期间事件循环能处理回调",
        actual="parse 直接在事件循环线程里执行"
        if ran_on_loop.is_set()
        else "事件循环未及时响应解析线程",
    )
    values = [getattr(result, "value", describe(result)) for result in results]
    expected = [f"已解析 /delay/0?n={index}" for index in range(3)]
    assert values == expected, explain(
        "parse 的返回值应该放进结果的 value",
        expected=expected,
        actual=values,
    )


async def check_slot_released(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """parse 执行期间，请求名额已经让给了下一个请求。"""
    first_seen = server.received
    next_arrived: list[bool] = []

    def waiting_parse(body: bytes) -> str:
        if body.endswith(b"n=0"):  # 只有先拿到名额的那个等
            deadline = time.monotonic() + 3
            while server.received < first_seen + 2 and time.monotonic() < deadline:
                time.sleep(0.01)
            next_arrived.append(server.received >= first_seen + 2)
        return body.decode()

    urls = [server.url(f"/delay/0?n={index}") for index in range(2)]
    await fetch_all_within(fetcher, client, urls, waiting_parse, limit=1, timeout=30, seconds=10)
    assert next_arrived == [True], explain(
        "limit=1：第 1 个响应正在解析时，请求名额应该已经让出来，第 2 个请求可以发出",
        expected="解析期间服务端收到第 2 个请求",
        actual="等了 3 秒，第 2 个请求没有发出，可能是解析也占着名额",
    )


async def test_blocking(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient
) -> None:
    """parse 执行期间不卡住事件循环，也不占着请求名额"""
    await check_loop_responsive(fetcher, server, client)
    await check_slot_released(fetcher, server, client)
