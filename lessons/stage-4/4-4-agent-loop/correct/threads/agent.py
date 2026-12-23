"""执行一次用户任务：反复请求模型、执行工具，直到有一个明确的结束原因。"""

import json
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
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
    with ThreadPoolExecutor(max_workers=8) as pool:
        waiting = {
            pool.submit(execute, name, arguments): call_id
            for call_id, name, arguments in read_tool_calls(assistant)
        }
        return [
            {
                "role": "tool",
                "tool_call_id": waiting[future],
                "content": json.dumps(future.result()),
            }
            for future in as_completed(waiting)
        ]


# endregion run-tools


# region run
def run_agent(
    prompt: str,
    model: Model,
    *,
    history: Sequence[ChatMessage] = (),
    max_steps: int = 5,
    execute: Execute = execute_tool,
) -> RunResult:
    if max_steps < 1:
        raise ValueError("max_steps 至少是 1")

    messages: list[ChatMessage] = [*history] or [{"role": "system", "content": INSTRUCTIONS}]
    messages.append({"role": "user", "content": prompt})

    for step in range(1, max_steps + 1):
        try:
            choice = model(messages)
        except ModelError as error:
            return RunResult("failed", None, step, messages, error=error)

        verdict = judge_reply(choice)
        if verdict in ("refused", "incomplete"):
            return RunResult(verdict, None, step, messages, dropped=choice)

        assistant = choice["message"]
        messages.append(assistant)
        if verdict == "completed":
            return RunResult("completed", assistant["content"], step, messages)
        messages.extend(run_tools(assistant, execute))

    return RunResult("step_limit", None, max_steps, messages)


# endregion run
