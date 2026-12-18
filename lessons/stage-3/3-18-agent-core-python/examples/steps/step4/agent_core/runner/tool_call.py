from dataclasses import dataclass
from typing import Any, Literal

from agent_core.llm.accumulator import ModelToolCall
from agent_core.runner.active_runs import ApprovalDecision
from agent_core.runner.deps import ExecutorDeps
from agent_core.store.runs import Run
from agent_core.todo import unfinished
from agent_core.tools.base import Tool

type ToolErrorCode = Literal[
    "invalid_tool_arguments", "unknown_tool", "tool_rejected", "tool_timeout", "tool_error"
]


@dataclass(frozen=True, slots=True)
class ToolOutcome:
    """content 是交给模型的工具结果（成功或失败）；为 None 表示任务已结束，不再继续。"""

    content: str | None


STOP = ToolOutcome(None)


# region 处理一个工具调用
async def process_tool_call(deps: ExecutorDeps, run: Run, call: ModelToolCall) -> ToolOutcome:
    """一个工具调用的完整流程：登记 → 检查参数和工具 → 需要时等待确认 → 执行 → 记录结果。

    除了超时，所有失败都作为工具结果交给模型，由模型决定下一步，任务继续。
    """
    raise unfinished(5, "runner/tool_call.py 的 process_tool_call")


# endregion 处理一个工具调用


# region 等待确认
async def wait_for_decision(
    deps: ExecutorDeps, run: Run, tool_name: str, call_id: str, args: dict[str, object]
) -> ApprovalDecision | None:
    """写入 tool.approval_required，任务进入 waiting_approval（同一个事务），然后等用户的决定。

    任务已经结束时返回 None；任务被取消时 CancelledError 从这里一直传上去。
    """
    raise unfinished(5, "runner/tool_call.py 的 wait_for_decision")


# endregion 等待确认


# region 执行工具
async def execute_tool(
    deps: ExecutorDeps, run: Run, tool: Tool[Any], call_id: str, args: dict[str, object]
) -> ToolOutcome:
    raise unfinished(5, "runner/tool_call.py 的 execute_tool")


# endregion 执行工具


def record_failure(
    deps: ExecutorDeps, run: Run, tool_name: str, call_id: str, code: ToolErrorCode, message: str
) -> ToolOutcome:
    """写入 tool.failed 和对应的 tool 消息，失败信息作为工具结果交给模型。"""
    raise unfinished(5, "runner/tool_call.py 的 record_failure")


def insert_tool_message(
    deps: ExecutorDeps, run: Run, call_id: str, tool_name: str, content: str, created_at: str
) -> None:
    raise unfinished(5, "runner/tool_call.py 的 insert_tool_message")


def parse_arguments(raw: str) -> dict[str, object] | None:
    """参数必须是 JSON 对象；不是合法 JSON，或是数组、数字等其他值时返回 None。

    Python 的 json.loads 默认接受 NaN、Infinity，它们不是合法的 JSON，这里按不合法处理；
    解析出的字符串里可能有落单的代理码点（JSON 允许 "\\ud800" 这样的转义），
    无法存进数据库，也按不合法处理。
    """
    raise unfinished(5, "runner/tool_call.py 的 parse_arguments")


def reject_constant(name: str) -> object:
    raise unfinished(5, "runner/tool_call.py 的 reject_constant")
