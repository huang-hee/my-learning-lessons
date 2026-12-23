"""用对照表翻译异常，批次先收集结果和异常再分开。"""

from collections.abc import Awaitable, Callable, Sequence

type Tool = Callable[[str], Awaitable[str]]
type ToolCall = tuple[Tool, str]


class ToolError(Exception):
    def __init__(self, message: str = "工具调用失败") -> None:
        super().__init__(message)


class ToolInputError(ToolError):
    pass


class ToolUnavailableError(ToolError):
    pass


TRANSLATE: dict[type[Exception], type[ToolError]] = {
    ValueError: ToolInputError,
    OSError: ToolUnavailableError,
}


async def run_tool(tool: Tool, arguments: str) -> str:
    try:
        return await tool(arguments)
    except tuple(TRANSLATE) as error:
        for kind, target in TRANSLATE.items():
            if isinstance(error, kind):
                raise target() from error
        raise


async def run_batch(calls: Sequence[ToolCall]) -> list[str]:
    outcomes: list[str | ToolError] = []
    for tool, arguments in calls:
        try:
            outcomes.append(await run_tool(tool, arguments))
        except ToolError as error:
            outcomes.append(error)
    failures = []
    for position, outcome in enumerate(outcomes, 1):
        if isinstance(outcome, ToolError):
            outcome.add_note(f"第 {position} 个工具调用失败")
            outcome.add_note("只包含位置")
            failures.append(outcome)
    if failures:
        raise ExceptionGroup(f"{len(failures)} 个工具失败", failures)
    return [outcome for outcome in outcomes if isinstance(outcome, str)]
