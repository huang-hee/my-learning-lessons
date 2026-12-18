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


def run_agent(prompt: str, model: Model, *, max_steps: int = 5) -> RunResult:
    messages: list[ChatMessage] = [{"role": "user", "content": prompt}]
    return RunResult("incomplete", None, 0, messages)
