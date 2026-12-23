import json
from dataclasses import dataclass
from typing import Any, Literal

from agent_core.clock import now
from agent_core.ids import new_id
from agent_core.llm.accumulator import ModelToolCall
from agent_core.runner.active_runs import ApprovalDecision
from agent_core.runner.deadline import ToolTimedOut, wait_at_most
from agent_core.runner.deps import ExecutorDeps
from agent_core.store.events import to_json_text
from agent_core.store.messages import Message, insert_message
from agent_core.store.outcomes import Failed, RunError
from agent_core.store.runs import Run, change_status
from agent_core.store.tool_calls import insert_tool_call, record_tool_result, set_tool_call_status
from agent_core.tools.base import Tool, ToolContext, ToolError
from agent_core.tools.registry import find_tool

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
    # call_id 由服务生成：模型给的 id 不保证全局唯一，只在回传给模型时使用
    call_id = new_id("call")
    args = parse_arguments(call.arguments)
    data: dict[str, object] = {"call_id": call_id, "name": call.name, "arguments": args}
    if args is None:
        data["raw_arguments"] = call.arguments

    def register() -> None:
        insert_tool_call(
            deps.db,
            call_id=call_id,
            run_id=run.id,
            name=call.name,
            arguments=call.arguments,
            created_at=now(),
        )

    if deps.events.append(run.id, "tool.requested", data, register) is None:
        return STOP

    def fail(code: ToolErrorCode, message: str) -> ToolOutcome:
        return record_failure(deps, run, call.name, call_id, code, message)

    if args is None:
        return fail("invalid_tool_arguments", "参数不是合法的 JSON 对象")
    tool = find_tool(call.name)
    if tool is None:
        return fail("unknown_tool", f"没有名为 {call.name} 的工具")
    if invalid := tool.validate(args):
        return fail("invalid_tool_arguments", f"参数不合法：{'、'.join(invalid)}")

    final_args = args
    if tool.needs_approval:
        decision = await wait_for_decision(deps, run, call.name, call_id, args)
        if decision is None:
            return STOP
        if decision.decision == "reject":
            return fail("tool_rejected", "用户拒绝执行这个工具调用")
        final_args = decision.arguments

    return await execute_tool(deps, run, tool, call_id, final_args)


# endregion 处理一个工具调用


# region 等待确认
async def wait_for_decision(
    deps: ExecutorDeps, run: Run, tool_name: str, call_id: str, args: dict[str, object]
) -> ApprovalDecision | None:
    """写入 tool.approval_required，任务进入 waiting_approval（同一个事务），然后等用户的决定。

    任务已经结束时返回 None；任务被取消时 CancelledError 从这里一直传上去。
    """

    def enter_waiting() -> None:
        at = now()
        set_tool_call_status(deps.db, call_id, "waiting_approval", at)
        change_status(deps.db, run.id, "running", "waiting_approval", at)

    data: dict[str, object] = {"call_id": call_id, "name": tool_name, "arguments": args}
    if deps.events.append(run.id, "tool.approval_required", data, enter_waiting) is None:
        return None
    # 确认接口已经记录决定、写好 tool.approval_resolved，这里只拿结果
    return await deps.active_runs.wait_for_approval(run.id, call_id)


# endregion 等待确认


# region 执行工具
async def execute_tool(
    deps: ExecutorDeps, run: Run, tool: Tool[Any], call_id: str, args: dict[str, object]
) -> ToolOutcome:
    seconds = deps.config.tool_timeout_ms / 1000
    context = ToolContext(owner=run.owner, run_id=run.id)
    try:
        output = await wait_at_most(tool.execute(args, context), seconds)
    except ToolTimedOut:
        message = f"工具执行超过 {deps.config.tool_timeout_ms} 毫秒"
        record_failure(deps, run, tool.name, call_id, "tool_timeout", message)
        deps.events.finish(run.id, Failed(RunError("tool_timeout", message)))
        return STOP
    except ToolError as error:
        return record_failure(deps, run, tool.name, call_id, "tool_error", str(error))

    content = to_json_text(output.result)

    def save_result() -> None:
        at = now()
        # 工具的写入和它的记录在同一个事务里：任务已经结束时，两者都不会发生
        if output.persist is not None:
            output.persist(deps.db)
        record_tool_result(deps.db, call_id, result=content, updated_at=at)
        insert_tool_message(deps, run, call_id, tool.name, content, at)

    data: dict[str, object] = {"call_id": call_id, "result": output.result}
    if deps.events.append(run.id, "tool.completed", data, save_result) is None:
        return STOP
    return ToolOutcome(content)


# endregion 执行工具


def record_failure(
    deps: ExecutorDeps, run: Run, tool_name: str, call_id: str, code: ToolErrorCode, message: str
) -> ToolOutcome:
    """写入 tool.failed 和对应的 tool 消息，失败信息作为工具结果交给模型。"""
    error = {"code": code, "message": message}
    content = to_json_text({"error": error})

    def save_failure() -> None:
        at = now()
        record_tool_result(deps.db, call_id, error_code=code, updated_at=at)
        insert_tool_message(deps, run, call_id, tool_name, content, at)

    data: dict[str, object] = {"call_id": call_id, "error": error}
    if deps.events.append(run.id, "tool.failed", data, save_failure) is None:
        return STOP
    return ToolOutcome(content)


def insert_tool_message(
    deps: ExecutorDeps, run: Run, call_id: str, tool_name: str, content: str, created_at: str
) -> None:
    message = Message(
        id=new_id("msg"),
        session_id=run.session_id,
        run_id=run.id,
        role="tool",
        content=content,
        created_at=created_at,
        tool_call_id=call_id,
        tool_name=tool_name,
    )
    insert_message(deps.db, message)


def parse_arguments(raw: str) -> dict[str, object] | None:
    """参数必须是 JSON 对象；不是合法 JSON，或是数组、数字等其他值时返回 None。

    Python 的 json.loads 默认接受 NaN、Infinity，它们不是合法的 JSON，这里按不合法处理；
    解析出的字符串里可能有落单的代理码点（JSON 允许 "\\ud800" 这样的转义），
    无法存进数据库，也按不合法处理。
    """
    try:
        value = json.loads(raw, parse_constant=reject_constant)
        to_json_text(value).encode()
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def reject_constant(name: str) -> object:
    raise ValueError(f"不是合法的 JSON：{name}")
