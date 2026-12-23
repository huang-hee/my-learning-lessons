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


# region judge-reply
type Verdict = Literal["completed", "tools", "refused", "incomplete"]


def judge_reply(choice: Choice) -> Verdict:
    """这条回复接下来该怎么办。"""
    message, reason = choice["message"], choice["finish_reason"]
    if message.get("refusal") or reason == "content_filter":
        return "refused"
    if reason not in ("stop", "tool_calls"):
        return "incomplete"
    try:
        calls = read_tool_calls(message)
    except ValueError:
        return "incomplete"
    if calls:
        return "tools"
    if reason == "stop" and (message.get("content") or "").strip():
        return "completed"
    return "incomplete"


# endregion judge-reply


# region run-tools
def run_tools(assistant: ChatMessage, execute: Execute = execute_tool) -> list[ChatMessage]:
    """执行这条回复里的每个调用，一个调用一条结果。"""
    return [
        {
            "role": "tool",
            "tool_call_id": call_id,
            "content": json.dumps(execute(name, arguments), ensure_ascii=False),
        }
        for call_id, name, arguments in read_tool_calls(assistant)
    ]


# endregion run-tools


# region run
def advance(
    messages: tuple[ChatMessage, ...], model: Model, execute: Execute, step: int, limit: int
) -> RunResult:
    if step > limit:
        return RunResult("step_limit", None, limit, list(messages))
    try:
        choice = model(list(messages))
    except ModelError as error:
        return RunResult("failed", None, step, list(messages), error=error)
    match judge_reply(choice):
        case "tools":
            grown = (*messages, choice["message"], *run_tools(choice["message"], execute))
            return advance(grown, model, execute, step + 1, limit)
        case "completed":
            answer = choice["message"]["content"]
            return RunResult("completed", answer, step, [*messages, choice["message"]])
        case verdict:
            return RunResult(verdict, None, step, list(messages), dropped=choice)


def run_agent(
    prompt: str,
    model: Model,
    *,
    history: Sequence[ChatMessage] = (),
    max_steps: int = 5,
    execute: Execute = execute_tool,
) -> RunResult:
    if max_steps <= 0:
        raise ValueError(f"max_steps 不能是 {max_steps}")
    start = tuple(history) or ({"role": "system", "content": INSTRUCTIONS},)
    return advance((*start, {"role": "user", "content": prompt}), model, execute, 1, max_steps)


# endregion run
