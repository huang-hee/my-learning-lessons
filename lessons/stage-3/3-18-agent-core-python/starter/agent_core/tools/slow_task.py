import asyncio
from typing import Annotated

from pydantic import Field

from agent_core.tools.base import (
    ACCEPT_INTEGRAL_FLOAT,
    Tool,
    ToolArguments,
    ToolContext,
    ToolOutput,
)


class SlowTaskArguments(ToolArguments):
    """等待指定秒数后完成，自动执行，可被取消，受 TOOL_TIMEOUT_MS 限制"""

    seconds: Annotated[int, Field(ge=1, le=60), ACCEPT_INTEGRAL_FLOAT]


class SlowTask(Tool[SlowTaskArguments]):
    name = "slow_task"
    description = "等待指定的秒数后完成，用来演示耗时工具的取消和超时"
    arguments = SlowTaskArguments

    async def run(self, args: SlowTaskArguments, context: ToolContext) -> ToolOutput:
        # asyncio.sleep 在取消时立即抛出 CancelledError，不用像 Node 那样把信号一路传进来
        await asyncio.sleep(args.seconds)
        return ToolOutput({"done": True})
