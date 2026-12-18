"""用同一个脚本观察起始代码和参考答案。"""

import asyncio
import io
import logging
import sys
from pathlib import Path

if str(Path.cwd()) not in sys.path:
    sys.path.insert(0, str(Path.cwd()))

from executor import ToolCall, ToolError, run_batch, run_tool  # noqa: E402
from request_logs import handle_request, make_handler  # noqa: E402

SAMPLE_PRIVATE = "only-for-demo"


async def bad(arguments: str) -> str:
    raise ValueError(f"无法解析 {arguments}\n第二行")


async def down(arguments: str) -> str:
    raise ConnectionError("工具连接断开")


# region chain
async def show_chain() -> None:
    print("① 单次调用能追到原始异常")
    try:
        result = await run_tool(bad, SAMPLE_PRIVATE)
    except ToolError as error:
        print(f"{type(error).__name__} ← {type(error.__cause__).__name__}")
    else:
        print(f"调用返回 {result!r}，没有看到异常")


# endregion chain


# region group
async def show_group() -> None:
    print("② 一个批次的两个失败一起交给调用方")
    calls: list[ToolCall] = [(bad, SAMPLE_PRIVATE), (down, "lookup")]
    try:
        results = await run_batch(calls)
    except* ToolError as group:
        for error in group.exceptions:
            print(f"{type(error).__name__}，{getattr(error, '__notes__', [])}")
    else:
        print(f"结果是 {results!r}，没有看到异常组")


# endregion group


async def show_logs() -> None:
    print("③ 两个请求交错执行，编号跟着请求走")
    stream = io.StringIO()
    logger = logging.getLogger("lesson.tool_demo")
    logger.addHandler(make_handler(stream))
    logger.setLevel(logging.INFO)
    logger.propagate = False
    first_inside = asyncio.Event()
    second_inside = asyncio.Event()
    release_second = asyncio.Event()

    async def first(arguments: str) -> str:
        logger.info("first_waiting")
        first_inside.set()
        await second_inside.wait()
        logger.info("first_resumed")
        return await bad(arguments)

    async def second(arguments: str) -> str:
        await first_inside.wait()
        logger.info("second_started")
        second_inside.set()
        await release_second.wait()
        logger.info("second_resumed")
        return arguments

    async def first_request() -> None:
        try:
            await handle_request("req-A", [(first, SAMPLE_PRIVATE)], logger)
        except* ToolError:
            pass
        finally:
            release_second.set()

    await asyncio.gather(first_request(), handle_request("req-B", [(second, "ok")], logger))
    logger.info("after_requests")
    print(stream.getvalue(), end="")
    print(f"日志出现原始参数：{'是' if SAMPLE_PRIVATE in stream.getvalue() else '否'}")


async def main() -> None:
    await show_chain()
    await show_group()
    await show_logs()


if __name__ == "__main__":
    asyncio.run(main())
