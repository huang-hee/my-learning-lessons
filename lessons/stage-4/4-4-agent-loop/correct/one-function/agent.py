"""执行一次用户任务：反复请求模型、执行工具，直到有一个明确的结束原因。"""

import json
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from chat import ChatMessage, Choice, Model, ModelError
from tools import Execute, execute_tool, read_tool_calls

# region instructions
INSTRUCTIONS = """你是一个查天气和算账的助手。
- 需要实时天气或金额时调用工具，不要猜，也不要心算。
- 工具返回 error 时，按说明改正参数，或者告诉用户查不到。不要编造结果。
- 信息够了就直接回答，不要重复查同一件事。
- 工具做不到的事，直接说明做不到。"""
# endregion instructions


# region result
type Status = Literal["completed", "refused", "incomplete", "step_limit", "failed"]


@dataclass
class RunResult:
    status: Status
    answer: str | None  # 只有 completed 时有值
    steps: int  # 请求了几次模型
    messages: list[ChatMessage]  # 始终合法，可以接着用
    dropped: Choice | None = None  # 没有放进历史的那条回复，留着排查
    error: ModelError | None = None  # 只有 failed 时有值


# endregion result


# region run
def run_agent(
    prompt: str,
    model: Model,
    *,
    history: Sequence[ChatMessage] = (),
    max_steps: int = 5,
    execute: Execute = execute_tool,
) -> RunResult:
    assert_positive(max_steps)
    messages: list[ChatMessage] = list(history)
    if not messages or messages[0]["role"] != "system":
        messages.insert(0, {"role": "system", "content": INSTRUCTIONS})
    messages.append({"role": "user", "content": prompt})
    result = RunResult("step_limit", None, 0, messages)

    while result.steps < max_steps:
        result.steps += 1
        try:
            reply = model(messages)
        except ModelError as error:
            result.status, result.error = "failed", error
            break
        message, reason = reply["message"], reply["finish_reason"]
        if message.get("refusal") or reason == "content_filter":
            result.status, result.dropped = "refused", reply
            break
        try:
            calls = read_tool_calls(message) if reason in ("stop", "tool_calls") else None
        except ValueError:
            calls = None
        answer = message.get("content")
        finished = reason == "stop" and answer is not None and not answer.isspace() and answer
        if calls is None or not (calls or finished):
            result.status, result.dropped = "incomplete", reply
            break
        messages.append(message)
        if not calls:
            result.status, result.answer = "completed", answer
            break
        for call_id, name, arguments in calls:
            try:
                output = json.dumps(execute(name, arguments), ensure_ascii=False, indent=1)
            except Exception:
                output = json.dumps({"error": {"code": "tool_failed", "message": "没有执行成功"}})
            messages.append({"role": "tool", "tool_call_id": call_id, "content": output})
    return result


def assert_positive(max_steps: int) -> None:
    if max_steps < 1:
        raise ValueError("至少要允许一步")


# endregion run
