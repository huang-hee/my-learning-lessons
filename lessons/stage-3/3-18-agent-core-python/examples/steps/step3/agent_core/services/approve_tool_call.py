from typing import Literal

from pydantic import BaseModel, Field, JsonValue

from agent_core.app import Core
from agent_core.store.runs import Run
from agent_core.todo import unfinished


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
    raise unfinished(5, "services/approve_tool_call.py 的 approve_tool_call")


# endregion 确认工具调用
