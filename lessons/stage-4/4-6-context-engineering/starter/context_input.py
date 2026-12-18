"""为下一次模型请求整理上下文。"""

from collections.abc import Callable
from dataclasses import dataclass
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


def trim_rounds(request: Request, input_budget: int, count: Callable[[Request], int]) -> Request:
    return request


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
    return trim_rounds(
        Request(system, rounds, (), (), None, current),
        input_budget,
        count,
    )


def shared_prefix(left: tuple[str, ...], right: tuple[str, ...]) -> int:
    return 0
