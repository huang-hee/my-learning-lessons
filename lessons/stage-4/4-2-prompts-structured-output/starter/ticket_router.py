"""把一条客服工单交给模型分类，校验回复，再决定进哪个队列。"""

import json
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, TypedDict

from pydantic import BaseModel

# region contract
MODEL = "mock"
MAX_ATTEMPTS = 2

# 示例用的四条工单，每条的分类和证据由 build_messages 写出
EXAMPLE_TICKETS = (
    "账单上出现了两笔扣款。",
    "重置密码后仍然无法登录。",
    "导出的表格能不能加一列备注？",
    "登录后发现会员费被重复扣了。",
)


class Message(TypedDict):
    role: Literal["system", "user", "assistant"]
    content: str


class ChatRequest(TypedDict):
    model: str
    messages: list[Message]
    response_format: dict[str, object]


@dataclass(frozen=True)
class ModelReply:
    """一次模型回复。只有正常结束且没有拒绝，text 才值得解析。"""

    text: str | None
    finish_reason: str
    refusal: str | None = None


Send = Callable[[ChatRequest], ModelReply]
# endregion contract


# region failures
class OutputError(ValueError):
    """模型回复没有通过本地校验，可以带着原因请模型改一次。"""


FailureReason = Literal["refused", "incomplete", "invalid_output"]


class ClassificationFailed(RuntimeError):
    """没有得到可用的分类。reason 给程序分支用，detail 给开发者排查用。"""

    def __init__(self, reason: FailureReason, detail: str) -> None:
        super().__init__(f"{reason}：{detail}")
        self.reason = reason
        self.detail = detail


@dataclass(frozen=True)
class TicketOutcome:
    """queue 是工单进入的队列，notice 是客服页面显示的一句话。"""

    queue: str
    notice: str


# endregion failures


# region wrap
def wrap_ticket(ticket: str) -> str:
    """把工单原文放进 JSON 字符串。原文里的引号和换行会被转义，跑不出这个字段。"""
    return json.dumps({"ticket": ticket}, ensure_ascii=False)


# endregion wrap


# region messages
def build_messages(ticket: str) -> list[Message]:
    return [{"role": "user", "content": ticket}]


# endregion messages


# region route
class TicketRoute(BaseModel):
    category: str
    evidence: str


# endregion route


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
    reply = send(
        {
            "model": MODEL,
            "messages": build_messages(ticket),
            "response_format": build_response_format(),
        }
    )
    return parse_route(reply.text or "", ticket)


# endregion classify


# region outcome
def route_ticket(ticket: str, send: Send) -> TicketOutcome:
    route = classify(ticket, send)
    return TicketOutcome(queue=route.category, notice="已自动分类。")


# endregion outcome
