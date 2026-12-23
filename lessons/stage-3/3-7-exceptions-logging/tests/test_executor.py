import asyncio
import traceback
from collections.abc import Awaitable, Callable
from logging import Logger
from pathlib import Path
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_raises_async, await_within, explain, target_dir

type Tool = Callable[[str], Awaitable[str]]


def failing(error: BaseException) -> Tool:
    async def tool(arguments: str) -> str:
        raise error

    return tool


def record_new_tasks(places: list[traceback.FrameSummary]) -> None:
    """记下学习者的代码在哪一行创建了任务。"""
    folder = target_dir().resolve()

    def factory(loop: asyncio.AbstractEventLoop, coro: Any, **options: Any) -> asyncio.Task[Any]:
        for frame in reversed(traceback.extract_stack()):
            if Path(frame.filename).resolve().parent == folder:
                places.append(frame)
                break
        return asyncio.Task(coro, loop=loop, **options)

    asyncio.get_running_loop().set_task_factory(factory)


def test_returns(executor: ModuleType) -> None:
    """成功的调用返回工具结果，批次结果保持输入顺序"""

    async def tool(arguments: str) -> str:
        return f"<{arguments}>"

    async def check() -> None:
        single = await executor.run_tool(tool, "first")
        results = await executor.run_batch([(tool, "first"), (tool, "second")])
        empty = await executor.run_batch([])
        assert_equal("检查工具的实际返回值", expected="<first>", actual=single)
        assert_equal("检查批次的返回值和顺序", expected=["<first>", "<second>"], actual=results)
        assert_equal("检查空批次", expected=[], actual=empty)

    asyncio.run(await_within(check(), seconds=2))


def test_errors(executor: ModuleType, request_logs: ModuleType) -> None:
    """参数错误和服务错误转成各自的工具异常并保留原因，其他异常原样抛出"""

    async def check_translated() -> None:
        for original, kind in [
            (ValueError("错误参数"), executor.ToolInputError),
            (ConnectionError("连接断开"), executor.ToolUnavailableError),
        ]:
            error = await assert_raises_async(
                kind,
                executor.run_tool(failing(original), "sample"),
                note=f"工具抛出 {type(original).__name__} 时，run_tool 要转成 {kind.__name__}",
            )
            assert_equal(
                "两个业务异常都应属于 ToolError",
                expected=True,
                actual=isinstance(error, executor.ToolError),
            )
            if error.__cause__ is not original:
                raise AssertionError(
                    explain(
                        f"run_tool 抛出的 {kind.__name__} 要能通过 __cause__ 找回工具抛出的原对象",
                        expected=f"__cause__ 是 {original!r}",
                        actual=f"__cause__ 是 {error.__cause__!r}",
                    )
                )

    interrupt = KeyboardInterrupt()
    new_tasks: list[traceback.FrameSummary] = []

    async def check_untouched() -> None:
        record_new_tasks(new_tasks)
        for original in [interrupt, asyncio.CancelledError(), RuntimeError("程序错误")]:
            calls = [(failing(original), "sample")]
            for operation in (
                executor.run_tool(*calls[0]),
                executor.run_batch(calls),
                request_logs.handle_request("request", calls, Logger("judge.control")),
            ):
                # 在当前任务里捕获，避免 asyncio 把没接住的 KeyboardInterrupt 交给事件循环。
                caught = None
                try:
                    await operation
                except BaseException as error:
                    caught = error
                assert_equal(
                    "中断和未约定的错误应该穿过每一层，不能改类型或吞掉",
                    expected=(type(original).__name__, True),
                    actual=(type(caught).__name__, caught is original),
                )

    asyncio.run(await_within(check_translated(), seconds=2))
    try:
        asyncio.run(await_within(check_untouched(), seconds=2))
    except KeyboardInterrupt as error:
        if error is not interrupt:
            raise
        # 每一层各测一次，最后创建的任务就是让中断跑掉的那个
        layer = new_tasks[-1].name if new_tasks else "调用方"
        place = (
            f"\n位置：{Path(new_tasks[-1].filename).name} 第 {new_tasks[-1].lineno} 行："
            f"{new_tasks[-1].line}"
            if new_tasks
            else ""
        )
        raise AssertionError(
            explain(
                f"工具抛出 KeyboardInterrupt 时，它要从 {layer} 的 await 处抛出。"
                "工具要在当前任务里逐个 await；用 asyncio.gather、create_task 放进别的任务，"
                f"中断会越过 {layer}，直接停掉整个事件循环{place}",
                expected=f"在当前任务里 await，中断从 {layer} 抛出",
                actual=f"事件循环被中断，{layer} 没有机会收尾",
            )
        ) from None


def test_batch(executor: ModuleType, request_logs: ModuleType) -> None:
    """批次用 ExceptionGroup 报出所有工具失败，并注明出错位置"""

    async def check() -> None:
        reached: list[str] = []
        bad = ValueError("错误参数")
        unavailable = OSError("连接断开")

        async def ok(arguments: str) -> str:
            reached.append(arguments)
            return arguments

        group = await assert_raises_async(
            ExceptionGroup,
            executor.run_batch([(failing(bad), "a"), (ok, "b"), (failing(unavailable), "c")]),
            note="批次里三个工具：参数错误、成功、服务断开。都执行完再一起报出失败",
        )
        assert_equal("中间那次成功也应运行", expected=["b"], actual=reached)
        assert_equal("分组应有两项", expected=2, actual=len(group.exceptions))
        first, last = group.exceptions
        assert_equal(
            "分组仍能追到原始错误",
            expected=(bad, unavailable),
            actual=(first.__cause__, last.__cause__),
        )
        for position, error in [(1, first), (3, last)]:
            note = f"第 {position} 个工具调用失败"
            notes = getattr(error, "__notes__", [])
            if note not in notes:
                raise AssertionError(
                    explain(
                        f"第 {position} 个工具失败，它的异常要用 add_note 注明位置",
                        expected=f"附注里有「{note}」",
                        actual=f"附注是 {notes}",
                    )
                )

        reached.clear()

        async def expected_failure(arguments: str) -> str:
            reached.append(arguments)
            raise ValueError("可预期的参数错误")

        async def after_failure(arguments: str) -> str:
            reached.append(arguments)
            return arguments

        for in_request in (False, True):
            original = RuntimeError("程序错误")
            calls = [
                (expected_failure, "先遇到预期失败"),
                (failing(original), "再遇到未约定异常"),
                (after_failure, "后续工具"),
            ]
            operation = (
                request_logs.handle_request("request", calls, Logger("judge.control"))
                if in_request
                else executor.run_batch(calls)
            )
            caught = await assert_raises_async(
                RuntimeError, operation, note="已经收集了预期失败，遇到未约定异常也应立即中止"
            )
            assert_equal(
                "把原来的 RuntimeError 交给调用方", expected=True, actual=caught is original
            )
            assert_equal(
                "遇到未约定异常后不再调用工具", expected=["先遇到预期失败"], actual=reached
            )
            reached.clear()

    asyncio.run(await_within(check(), seconds=2))
