"""常用断言：失败时抛出三段式说明，判题输出里只有中文说明、期望和实际。"""

import asyncio
import contextvars
import functools
import inspect
import threading
import time
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from lesson_kit._describe import (
    Location,
    call_mismatch,
    code_location,
    decorator_mistake,
    describe,
    describe_timeout,
    headline,
    innermost_location,
    learner_location,
    missing_name,
    short,
    thread_location,
)
from lesson_kit._errors import JudgeFailure, LessonKitError, explain
from lesson_kit._target import target_dir_or_none
from lesson_kit._watchdog import (
    MAX_RETRIES,
    RETRY_INTERVAL,
    Expired,
    interrupt_after,
    set_async_exc,
)

# await_within 里事件循环被卡住时，比限时多等这么久再打断：没卡住的超时由 asyncio 自己先发现
BLOCKED_GRACE = 0.5
# 超时后取消任务，等它收尾的最长时间
CANCEL_GRACE = 1.0


def show(value: object) -> str:
    """期望值、实际值的写法：repr，能看出字符串的引号、None 和空字符串的区别；太长时截断。"""
    return short(repr(value))


def _name(call: Callable[..., object]) -> str:
    """说明里怎么称呼被调用的函数：有名字时是「divide 」，lambda 时是「被测代码」。"""
    while isinstance(call, functools.partial):
        call = call.func
    name = getattr(call, "__name__", "")
    return f"{name} " if name and name != "<lambda>" else "被测代码"


def _stuck_at(location: Location | None) -> str:
    return f"\n卡在：{location}" if location else ""


def _where(error: BaseException) -> str:
    location = learner_location(error, target_dir_or_none())
    return f"（{location}）" if location else ""


def _reject_awaitable(result: object, helper: str) -> None:
    if inspect.isawaitable(result):
        if inspect.iscoroutine(result):
            result.close()
            code = result.cr_code
            location = code_location(code, target_dir_or_none())
            if location is not None:
                raise JudgeFailure(
                    explain(
                        f"你的 {code.co_name} 写成了 async def：调用它只得到协程，代码没有运行。"
                        f"这里要写成普通的 def\n位置：{location}",
                        expected=f"def {code.co_name}(…)，调用后直接得到结果",
                        actual="返回了协程",
                    )
                )
        raise LessonKitError(
            explain(
                f"{helper} 收到的函数返回了协程，没有真正运行",
                expected="同步函数；异步的用 await_within 或 assert_raises_async",
                actual=f"返回了 {type(result).__name__}",
            )
        )


def assert_equal(note: str, *, expected: object, actual: object) -> None:
    """actual == expected，否则以三段式说明失败。期望值、实际值用 repr 显示。"""
    __tracebackhide__ = True
    if actual != expected:
        raise JudgeFailure(explain(note, expected=show(expected), actual=show(actual)))


def _stop_worker(worker: threading.Thread) -> None:
    """超时的调用还在另一个线程里跑：反复抛 Expired 让纯 Python 的死循环停下，不再占着 CPU。"""

    def keep_interrupting() -> None:
        for _ in range(MAX_RETRIES):
            if worker.ident is None or not worker.is_alive():
                return
            set_async_exc(worker.ident, Expired)
            worker.join(RETRY_INTERVAL)

    threading.Thread(target=keep_interrupting, name="lesson-kit-stop", daemon=True).start()


def call_within[T](call: Callable[[], T], *, seconds: float, note: str | None = None) -> T:
    """在 seconds 秒内调用完 call 并返回它的结果；超时以三段式说明失败。

    call 在另一个线程里运行：卡在死循环或一直等待时，测试进程不受影响，在 Windows 上也一样。
    因此 call 里不能注册信号处理函数（只有主线程能注册）；需要主线程的，用 start_python 放进子进程。
    call 抛出的异常原样抛出（判题插件会把它写成说明）。
    """
    __tracebackhide__ = True
    finished = threading.Event()
    result: list[T] = []
    errors: list[BaseException] = []
    context = contextvars.copy_context()

    def run() -> None:
        try:
            result.append(context.run(call))
        except BaseException as error:  # 在主线程里重新抛出
            errors.append(error)
        finally:
            finished.set()

    worker = threading.Thread(target=run, name="lesson-kit-call", daemon=True)
    worker.start()
    if not finished.wait(seconds):
        location = thread_location(worker.ident, target_dir_or_none())
        _stop_worker(worker)
        raise JudgeFailure(
            explain(
                (
                    note
                    or f"{_name(call)}超过 {seconds:g} 秒还没返回："
                    "可能有死循环，或者在等一个不会来的结果"
                )
                + _stuck_at(location),
                expected=f"{seconds:g} 秒内返回",
                actual="一直没有返回",
            )
        )
    if errors:
        raise errors[0]
    _reject_awaitable(result[0], "call_within")
    return result[0]


def _blocked(seconds: float, error: BaseException | None) -> JudgeFailure:
    location = learner_location(error, target_dir_or_none()) if error is not None else None
    return JudgeFailure(
        explain(
            "事件循环被卡住了：async 函数里调用了会阻塞的函数（如 time.sleep、同步的网络请求），"
            "或者有一段不 await 就不停的循环" + _stuck_at(location),
            expected=f"{seconds:g} 秒内完成，期间事件循环能切换到别的任务",
            actual=f"超过 {seconds + BLOCKED_GRACE:g} 秒事件循环都没能切换",
        )
    )


@contextmanager
def waiting_for(what: str) -> Iterator[None]:
    """写明判题这一步在等什么，等到超时时说明里就有它：「判题等了 6 秒没有等到……」。

    what 接在「没有等到」后面，可以带上改法，如「响应头：先返回流式响应，再逐片读模型」。
    限时仍由里面的代码自己设。用在异步代码里也写 with，不是 async with。
    """
    started = time.monotonic()
    try:
        yield
    except Exception as error:
        text = describe_timeout(
            error, target_dir_or_none(), what=what, waited=time.monotonic() - started
        )
        if text is None:
            raise
        raise JudgeFailure(text) from error


async def await_within[T](awaitable: Awaitable[T], *, seconds: float, note: str | None = None) -> T:
    """在 seconds 秒内等到 awaitable 完成并返回结果；超时时取消它，以三段式说明失败。

    awaitable 卡住了整个事件循环（async 函数里 time.sleep、不 await 的死循环）时也能发现并说明，
    不用等 pytest-timeout。awaitable 抛出的异常原样抛出。
    """
    __tracebackhide__ = True
    task: asyncio.Future[T] = asyncio.ensure_future(awaitable)
    try:
        with interrupt_after(seconds + BLOCKED_GRACE):
            await asyncio.wait({task}, timeout=seconds)
    except Expired as error:
        task.cancel()
        raise _blocked(seconds, error) from None
    if task.done():
        if not task.cancelled() and isinstance(task.exception(), Expired):
            raise _blocked(seconds, task.exception()) from None
        return task.result()

    frames = task.get_stack(limit=None) if isinstance(task, asyncio.Task) else []
    location = innermost_location(frames, target_dir_or_none())
    task.cancel()
    finished, _ = await asyncio.wait({task}, timeout=CANCEL_GRACE)
    swallowed = ""
    if not finished:
        swallowed = (
            f"，取消后 {CANCEL_GRACE:g} 秒也没有结束（可能接住了 CancelledError 没有再抛出）"
        )
        await _force_finish(task)
    raise JudgeFailure(
        explain(
            (note or f"超过 {seconds:g} 秒还没完成：可能在等一个不会来的结果，或者没有超时控制")
            + _stuck_at(location),
            expected=f"{seconds:g} 秒内完成",
            actual=f"一直没有完成{swallowed}",
        )
    )


async def _force_finish(task: asyncio.Future[Any]) -> None:
    """取消不掉的任务（被测代码接住了 CancelledError 又接着等）：
    让它正在等的那个 Future 抛出 Expired。

    except asyncio.CancelledError 接不住 Expired，任务因此结束。不这样做的话，测试结束时
    pytest-asyncio 关闭事件循环要等所有任务结束，会一直卡住。用到了 Task 的内部属性 _fut_waiter，
    拿不到时什么都不做。
    """
    for _ in range(3):
        waiter = getattr(task, "_fut_waiter", None)
        if isinstance(waiter, asyncio.Future) and not waiter.done():
            waiter.set_exception(Expired())
        finished, _ = await asyncio.wait({task}, timeout=0.2)
        if finished:
            if not task.cancelled():
                task.exception()  # 取走异常，不让事件循环报「异常没人取」
            return


def _names(expected: type[BaseException] | tuple[type[BaseException], ...]) -> str:
    kinds = expected if isinstance(expected, tuple) else (expected,)
    return " 或 ".join(kind.__name__ for kind in kinds)


def _wrong_shape(error: BaseException, target: Path | None) -> bool:
    """被测代码的样子就不对，谈不上抛出了什么异常：名字不存在、参数对不上、得到的不是函数。"""
    return any(
        found(error, target) is not None
        for found in (missing_name, call_mismatch, decorator_mistake)
    )


def _wrong_exception(
    note: str,
    expected: type[BaseException] | tuple[type[BaseException], ...],
    error: BaseException,
) -> JudgeFailure:
    target = target_dir_or_none()
    if _wrong_shape(error, target):
        # 要调用的函数不存在、参数对不上：直接说清楚，比「抛出了 AttributeError / TypeError」清楚
        return JudgeFailure(describe(error, target))
    return JudgeFailure(
        explain(
            note,
            expected=f"抛出 {_names(expected)}",
            actual=f"抛出了 {headline(error)}{_where(error)}",
        )
    )


def assert_raises[E: BaseException](
    expected: type[E] | tuple[type[E], ...],
    call: Callable[[], object],
    *,
    note: str,
    seconds: float | None = None,
) -> E:
    """调用 call 应当抛出 expected（可以是几种类型的元组），返回抛出的异常，供进一步检查。

    没抛出、抛出了别的异常，都以三段式说明失败。给了 seconds 时按 call_within 限时。
    """
    __tracebackhide__ = True
    try:
        result = call_within(call, seconds=seconds) if seconds is not None else call()
    except (JudgeFailure, LessonKitError, KeyboardInterrupt):
        raise
    except BaseException as error:
        if isinstance(error, expected):
            return error
        raise _wrong_exception(note, expected, error) from error
    _reject_awaitable(result, "assert_raises")
    raise JudgeFailure(
        explain(
            note, expected=f"抛出 {_names(expected)}", actual=f"没有抛出异常，返回了 {show(result)}"
        )
    )


async def assert_raises_async[E: BaseException](
    expected: type[E] | tuple[type[E], ...],
    awaitable: Awaitable[object],
    *,
    note: str,
    seconds: float | None = None,
) -> E:
    """assert_raises 的异步版本：等待 awaitable，它应当抛出 expected。

    给了 seconds 时按 await_within 限时。
    """
    __tracebackhide__ = True
    try:
        if seconds is not None:
            result = await await_within(awaitable, seconds=seconds)
        else:
            result = await awaitable
    except (JudgeFailure, LessonKitError, KeyboardInterrupt):
        raise
    except BaseException as error:
        if isinstance(error, expected):
            return error
        raise _wrong_exception(note, expected, error) from error
    raise JudgeFailure(
        explain(
            note, expected=f"抛出 {_names(expected)}", actual=f"没有抛出异常，返回了 {show(result)}"
        )
    )


def assert_no_raise[T](call: Callable[[], T], *, note: str, seconds: float | None = None) -> T:
    """调用 call 不应抛出异常，返回它的结果；抛出时以三段式说明失败，「实际」里带出错的那一行。"""
    __tracebackhide__ = True
    try:
        result = call_within(call, seconds=seconds) if seconds is not None else call()
    except (JudgeFailure, LessonKitError, KeyboardInterrupt):
        raise
    except BaseException as error:
        target = target_dir_or_none()
        if _wrong_shape(error, target):
            raise JudgeFailure(describe(error, target)) from error
        raise JudgeFailure(
            explain(note, expected="不抛出异常", actual=f"抛出了 {headline(error)}{_where(error)}")
        ) from error
    _reject_awaitable(result, "assert_no_raise")
    return result
