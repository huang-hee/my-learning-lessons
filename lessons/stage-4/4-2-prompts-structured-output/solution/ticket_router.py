import json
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
    return [
        {
            "role": "system",
            "content": (
                "给一条客服工单分类。"
                "billing 表示付款、扣款或退款问题，access 表示登录或权限问题，"
                "other 用于其余问题。\n"
                "evidence 必须摘录一段支持分类的工单原文。"
                "只输出带 category 和 evidence 的 JSON 对象。"
            ),
        },
        {"role": "user", "content": "账单上出现了两笔扣款。"},
        {
            "role": "assistant",
            "content": '{"category":"billing","evidence":"两笔扣款"}',
        },
        {"role": "user", "content": "重置密码后仍然无法登录。"},
        {
            "role": "assistant",
            "content": '{"category":"access","evidence":"无法登录"}',
        },
        {"role": "user", "content": ticket},
    ]


# endregion messages


# region response-format
def build_response_format() -> dict[str, object]:
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "ticket_route",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "enum": list(CATEGORIES)},
                    "evidence": {"type": "string"},
                },
                "required": ["category", "evidence"],
                "additionalProperties": False,
            },
        },
    }


# endregion response-format


# region parse
def reject_constant(token: str) -> None:
    raise OutputError(f"JSON 格式：{token} 不是标准 JSON 值")


def parse_route(raw: str, ticket: str) -> TicketRoute:
    try:
        value: object = json.loads(raw, parse_constant=reject_constant)
    except json.JSONDecodeError as error:
        raise OutputError(f"JSON 格式：第 {error.lineno} 行第 {error.colno} 列无法解析") from error

    if not isinstance(value, dict):
        raise OutputError("字段校验：顶层应为对象")
    if value.keys() != {"category", "evidence"}:
        raise OutputError("字段校验：只允许且必须包含 category 和 evidence")

    category = value["category"]
    evidence = value["evidence"]
    if not isinstance(category, str) or category not in CATEGORIES:
        raise OutputError("字段校验：category 应为 billing、access 或 other")
    if not isinstance(evidence, str):
        raise OutputError("字段校验：evidence 应为字符串")
    if not evidence.strip() or evidence not in ticket:
        raise OutputError("工单证据：evidence 应为非空白的工单原文片段")

    return TicketRoute(category=category, evidence=evidence)


# endregion parse


# region classify
def classify(ticket: str, send: Send) -> TicketRoute:
    messages = build_messages(ticket)
    for attempt in range(1, MAX_ATTEMPTS + 1):
        raw = send(
            {
                "model": "mock",
                "messages": messages,
                "response_format": build_response_format(),
            }
        )
        try:
            return parse_route(raw, ticket)
        except OutputError as error:
            if attempt == MAX_ATTEMPTS:
                raise ClassificationFailed(str(error)) from error

            messages = [
                *messages,
                {"role": "assistant", "content": raw},
                {"role": "user", "content": f"{error}。请修复并只返回完整的 JSON 对象。"},
            ]

    raise AssertionError("分类至少执行一次")


# endregion classify
