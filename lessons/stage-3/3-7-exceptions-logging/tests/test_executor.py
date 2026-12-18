import asyncio
from collections.abc import Awaitable, Callable
from logging import Logger
from types import ModuleType

from lesson_kit import assert_equal, assert_raises_async, await_within

type Tool = Callable[[str], Awaitable[str]]


def failing(error: BaseException) -> Tool:
    async def tool(arguments: str) -> str:
        raise error

    return tool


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


def test_cause(executor: ModuleType) -> None:
    """参数错误和服务错误有各自的工具异常，且保留原始原因"""

    async def check() -> None:
        for original, kind in [
            (ValueError("错误参数"), executor.ToolInputError),
            (ConnectionError("连接断开"), executor.ToolUnavailableError),
        ]:
            error = await assert_raises_async(
                kind, executor.run_tool(failing(original), "sample"), note="转换预期的工具异常"
            )
            assert_equal(
                "两个业务异常都应属于 ToolError",
                expected=True,
                actual=isinstance(error, executor.ToolError),
            )
            assert_equal(
                "翻译了异常后还能通过 __cause__ 找回原对象",
                expected=True,
                actual=error.__cause__ is original,
            )

    asyncio.run(await_within(check(), seconds=2))


def test_control_errors(executor: ModuleType, request_logs: ModuleType) -> None:
    """键盘中断、取消和未约定的异常原样抛出"""

    async def check() -> None:
        for original in [KeyboardInterrupt(), asyncio.CancelledError(), RuntimeError("程序错误")]:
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

    asyncio.run(await_within(check(), seconds=2))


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
            note="跑完有正常调用和两次失败的批次",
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
            assert_equal("用附注注明出错的是第几个工具", expected=True, actual=note in notes)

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
