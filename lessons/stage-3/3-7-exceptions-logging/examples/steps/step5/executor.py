# region setup
from collections.abc import Awaitable, Callable, Sequence

type Tool = Callable[[str], Awaitable[str]]
type ToolCall = tuple[Tool, str]


class ToolError(Exception):
    pass


class ToolInputError(ToolError):
    pass


class ToolUnavailableError(ToolError):
    pass


# endregion setup


# region single
async def run_tool(tool: Tool, arguments: str) -> str:
    try:
        return await tool(arguments)
    except ValueError as error:
        raise ToolInputError("工具参数无效") from error
    except OSError as error:
        raise ToolUnavailableError("工具服务不可用") from error


# endregion single


# region batch
async def run_batch(calls: Sequence[ToolCall]) -> list[str]:
    results: list[str] = []
    failures: list[ToolError] = []
    for index, (tool, arguments) in enumerate(calls, start=1):
        try:
            results.append(await run_tool(tool, arguments))
        except ToolError as error:
            error.add_note(f"第 {index} 个工具调用失败")
            failures.append(error)

    if failures:
        raise ExceptionGroup("批次工具调用失败", failures)
    return results


# endregion batch
