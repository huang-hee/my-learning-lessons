from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, TypedDict

# region contract
CATEGORIES = ("billing", "access", "other")
MAX_ATTEMPTS = 2


class Message(TypedDict):
    role: Literal["system", "user", "assistant"]
    content: str


class ChatRequest(TypedDict):
    model: str
    messages: list[Message]
    response_format: dict[str, object]


@dataclass(frozen=True)
class TicketRoute:
    category: str
    evidence: str


class OutputError(ValueError):
    """模型回复没有通过本地校验。"""


class ClassificationFailed(RuntimeError):
    """限次修复用完，工单交给人工处理。"""


Send = Callable[[ChatRequest], str]
# endregion contract


# region messages
def build_messages(ticket: str) -> list[Message]:
    return [{"role": "user", "content": ticket}]


# endregion messages


# region response-format
def build_response_format() -> dict[str, object]:
    return {"type": "text"}


# endregion response-format


# region parse
def parse_route(raw: str, ticket: str) -> TicketRoute:
    raise OutputError("还没有实现本地校验")


# endregion parse


# region classify
def classify(ticket: str, send: Send) -> TicketRoute:
    raw = send(
        {
            "model": "mock",
            "messages": build_messages(ticket),
            "response_format": build_response_format(),
        }
    )
    return parse_route(raw, ticket)


# endregion classify
