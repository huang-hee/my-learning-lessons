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


async def run_batch(calls: Sequence[ToolCall]) -> list[str]:
    return [await run_tool(tool, arguments) for tool, arguments in calls]
