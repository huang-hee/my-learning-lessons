"""为下一次模型请求整理上下文。"""

from collections.abc import Callable

# region imports
from dataclasses import dataclass, replace

# endregion imports
from typing import Literal


# region messages
@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass(frozen=True)
class Message:
    role: Literal["user", "assistant", "tool"]
    content: str
    tool_calls: tuple[ToolCall, ...] = ()
    tool_call_id: str | None = None


type Round = tuple[Message, ...]
# endregion messages


# region memory
@dataclass(frozen=True)
class Approval:
    call_id: str
    status: Literal["pending", "approved", "denied"]


@dataclass(frozen=True)
class Fact:
    source: str
    text: str


@dataclass(frozen=True)
class Request:
    system: str
    rounds: tuple[Round, ...]
    approvals: tuple[Approval, ...]
    facts: tuple[Fact, ...]
    summary: str | None
    current: Round


class InputTooLarge(ValueError):
    """必留内容已经超过输入预算。"""


# endregion memory


# region trim
def trim_rounds(request: Request, input_budget: int, count: Callable[[Request], int]) -> Request:
    required = replace(request, rounds=())
    if count(required) > input_budget:
        raise InputTooLarge("必留内容超过输入预算")

    for removed in range(len(request.rounds)):
        candidate = replace(request, rounds=request.rounds[removed:])
        if count(candidate) <= input_budget:
            return candidate
    return required


# endregion trim


# region build-signature
def build_request(
    system: str,
    rounds: tuple[Round, ...],
    current: Round,
    *,
    input_budget: int,
    count: Callable[[Request], int],
    approvals: tuple[Approval, ...] = (),
    facts: tuple[Fact, ...] = (),
    summary: str | None = None,
) -> Request:
    # endregion build-signature
    # region build-body
    request = Request(system, rounds, approvals, facts, None, current)
    fitted = trim_rounds(request, input_budget, count)
    if summary is not None:
        with_summary = replace(fitted, summary=summary)
        if count(with_summary) <= input_budget:
            return with_summary
    return fitted
    # endregion build-body


# region prefix
def shared_prefix(left: tuple[str, ...], right: tuple[str, ...]) -> int:
    length = 0
    for first, second in zip(left, right, strict=False):
        if first != second:
            break
        length += 1
    return length


# endregion prefix
