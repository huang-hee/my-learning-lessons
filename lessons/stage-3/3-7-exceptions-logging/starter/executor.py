from collections.abc import Awaitable, Callable, Sequence

type Tool = Callable[[str], Awaitable[str]]
type ToolCall = tuple[Tool, str]


class ToolError(Exception):
    pass


class ToolInputError(ToolError):
    pass


class ToolUnavailableError(ToolError):
    pass


async def run_tool(tool: Tool, arguments: str) -> str:
    try:
        return await tool(arguments)
    except Exception:
        return ""


async def run_batch(calls: Sequence[ToolCall]) -> list[str]:
    return [await run_tool(tool, arguments) for tool, arguments in calls]
