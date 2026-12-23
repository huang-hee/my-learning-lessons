"""请求体用 Pydantic 的 dataclass，响应体手写字典。"""

import dataclasses
from typing import Any, Literal
from uuid import UUID

from pydantic import ConfigDict, Field, TypeAdapter, ValidationError
from pydantic.alias_generators import to_camel
from pydantic.dataclasses import dataclass

CONFIG = ConfigDict(alias_generator=to_camel, strict=True, extra="forbid")


@dataclass(config=CONFIG)
class ToolCall:
    id: str
    arguments: str
    name: str = Field(min_length=1)


@dataclass(config=CONFIG)
class Message:
    role: Literal["user", "assistant"]
    content: str = Field(max_length=8000)
    tool_calls: list[ToolCall] = dataclasses.field(default_factory=list)


@dataclass(config=CONFIG)
class ChatRequest:
    messages: list[Message] = Field(min_length=1)
    session_id: UUID | None = None
    max_steps: int = Field(default=8, ge=1, le=20)


ADAPTER = TypeAdapter(ChatRequest)


def parse_chat_request(raw_body: str) -> ChatRequest | list[str]:
    try:
        return ADAPTER.validate_json(raw_body)
    except ValidationError as error:
        result = []
        for issue in error.errors():
            path = ".".join(str(part) for part in issue["loc"])
            result.append(f"请修改 {path}。（{issue['msg']}）" if path else "请求体不是 JSON 对象")
        return result


def session_body(row: Any) -> dict[str, Any]:
    body = {
        "id": str(row.id),
        "title": row.title,
        "status": row.status.value,
        "createdAt": row.created_at.isoformat(),
    }
    if row.archived_at:
        body["archivedAt"] = row.archived_at.isoformat()
    return body
