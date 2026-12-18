import json
from typing import Literal

from pydantic import BaseModel, Field, JsonValue

from agent_core.app import Core
from agent_core.clock import now
from agent_core.runner.active_runs import ApprovalDecision
from agent_core.store.events import to_json_text
from agent_core.store.runs import Run, change_status, find_run, get_run
from agent_core.store.tool_calls import find_tool_call, record_decision
from agent_core.tools.registry import find_tool
from agent_core.web.errors import ApiError, invalid_request, not_found


class ApprovalBody(BaseModel):
    """确认请求的请求体。

    arguments 用 default_factory 而不是默认 None：JSON 里写了 null 要报错（不是对象），
    没写才算「不替换参数」，两者靠 model_fields_set 区分。
    JsonValue 会检查嵌套的每个值都是合法的 JSON 值，比如字符串里不能有落单的代理码点。
    """

    decision: Literal["approve", "reject"]
    arguments: dict[str, JsonValue] = Field(default_factory=dict)


# region 确认工具调用
def approve_tool_call(core: Core, owner: str, run_id: str, call_id: str, body: ApprovalBody) -> Run:
    """按规格的顺序检查：是否存在 → 请求格式 → 是否已有决定 → 是否正在等它 → 参数 → 记录决定。"""
    db, events, active_runs = core.db, core.events, core.active_runs
    run = find_run(db, run_id, owner)
    call = None if run is None else find_tool_call(db, run_id, call_id)
    if run is None or call is None:
        raise not_found("工具调用")

    decision = body.decision
    replacement = body.arguments if "arguments" in body.model_fields_set else None
    if decision == "reject" and replacement is not None:
        raise invalid_request(["arguments"], "拒绝时不能带 arguments")

    # 客户端超时重试会重复提交，同样的决定直接返回成功
    if call.decision is not None:
        if call.decision == decision:
            return run
        raise ApiError(
            409, "approval_conflict", f"这个调用已经是 {call.decision}，不能改为 {decision}"
        )
    if run.status != "waiting_approval" or not active_runs.is_waiting_for(run_id, call_id):
        raise ApiError(409, "run_not_waiting_approval", "任务没有在等待这个工具调用的确认")

    # 不写成 replacement or 原参数：空字典 {} 是假值，会被悄悄换成原参数，跳过下面的校验
    original: dict[str, object] = json.loads(call.arguments)
    final_args: dict[str, object] = dict(replacement) if replacement is not None else original
    tool = find_tool(call.name)
    if replacement is not None and tool is not None and (invalid := tool.validate(replacement)):
        raise ApiError(
            422,
            "invalid_tool_arguments",
            f"参数不合法：{'、'.join(invalid)}",
            details={"fields": invalid},
        )

    # 记录决定、任务回到 running、写事件，在同一个事务里提交
    def record() -> None:
        at = now()
        record_decision(db, call_id, decision, to_json_text(final_args), at)
        change_status(db, run_id, "waiting_approval", "running", at)

    data: dict[str, object] = {"call_id": call_id, "decision": decision, "arguments": final_args}
    events.append(run_id, "tool.approval_resolved", data, record)
    active_runs.deliver_approval(run_id, call_id, ApprovalDecision(decision, final_args))
    return get_run(db, run_id)


# endregion 确认工具调用
