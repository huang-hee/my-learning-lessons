"""执行一次用户任务，返回终态和本次任务的消息记录。"""

from dataclasses import dataclass
from typing import Literal

from chat import ChatMessage, Model


# region result
@dataclass
class RunResult:
    status: Literal["completed", "incomplete", "step_limit"]
    answer: str | None
    steps: int
    messages: list[ChatMessage]


# endregion result


# region run
def run_agent(prompt: str, model: Model, *, max_steps: int = 5) -> RunResult:
    messages: list[ChatMessage] = [{"role": "user", "content": prompt}]
    reply = model(messages)
    message = reply["message"]
    messages.append(message)
    calls = message.get("tool_calls", [])
    content = message.get("content")
    if reply["finish_reason"] == "stop" and not calls and content and content.strip():
        return RunResult("completed", content, 1, messages)
    return RunResult("incomplete", None, 1, messages)


# endregion run
