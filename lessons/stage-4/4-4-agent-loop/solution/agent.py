"""执行一次用户任务，返回终态和本次任务的消息记录。"""

# region imports
import json
from dataclasses import dataclass
from typing import Literal

from chat import ChatMessage, Model, ToolCall
from tools import execute_tool

# endregion imports


# region result
@dataclass
class RunResult:
    status: Literal["completed", "incomplete", "step_limit"]
    answer: str | None
    steps: int
    messages: list[ChatMessage]


# endregion result


# region observe
def observe(call: ToolCall) -> ChatMessage:
    function = call["function"]
    result = execute_tool(function.get("name", ""), function["arguments"])
    return {
        "role": "tool",
        "tool_call_id": call["id"],
        "content": json.dumps(result, ensure_ascii=False),
    }


# endregion observe


# region run
def run_agent(prompt: str, model: Model, *, max_steps: int = 5) -> RunResult:
    if max_steps < 0:
        raise ValueError("max_steps 不能小于 0")

    messages: list[ChatMessage] = [{"role": "user", "content": prompt}]
    for step in range(1, max_steps + 1):
        reply = model(messages)
        message = reply["message"]
        messages.append(message)

        calls = message.get("tool_calls", [])
        content = message.get("content")
        reason = reply["finish_reason"]
        if reason == "stop" and not calls and content and content.strip():
            return RunResult("completed", content, step, messages)
        if reason != "tool_calls" or not calls:
            return RunResult("incomplete", None, step, messages)
        for call in calls:
            messages.append(observe(call))

    return RunResult("step_limit", None, max_steps, messages)


# endregion run
