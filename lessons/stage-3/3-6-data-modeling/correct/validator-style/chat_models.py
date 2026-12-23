"""逐个字段写别名，先 json.loads 再校验，响应用 field_serializer。"""

import json
from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import (
    BaseModel,
    Field,
    StrictInt,
    StrictStr,
    ValidationError,
    field_serializer,
    field_validator,
)
from records import SessionRow


class Call(BaseModel, extra="forbid"):
    id: StrictStr
    name: StrictStr = Field(min_length=1)
    arguments: StrictStr


class Message(BaseModel, extra="forbid"):
    role: StrictStr
    content: StrictStr = Field(max_length=8000)
    tool_calls: list[Call] = Field(default=[], alias="toolCalls")

    @field_validator("role")
    @classmethod
    def known_role(cls, value: str) -> str:
        if value not in ("user", "assistant"):
            raise ValueError("只能是 user 或 assistant")
        return value


class ChatRequest(BaseModel, extra="forbid"):
    session_id: UUID | None = Field(default=None, alias="sessionId")
    max_steps: StrictInt = Field(default=8, alias="maxSteps", ge=1, le=20)
    messages: list[Message] = Field(min_length=1)
    trace: list[str] = Field(default=[], exclude=True)


def parse_chat_request(raw_body: str) -> ChatRequest | list[str]:
    try:
        return ChatRequest.model_validate(json.loads(raw_body))
    except json.JSONDecodeError as error:
        return [f"第 {error.lineno} 行附近不是合法的 JSON"]
    except ValidationError as error:
        return [f"[{i['msg']}] {'.'.join(map(str, i['loc']))}." for i in error.errors()]


class SessionBody(BaseModel):
    id: UUID
    title: str
    status: str
    created: datetime = Field(serialization_alias="createdAt")
    archived: datetime | None = Field(default=None, serialization_alias="archivedAt")

    @field_serializer("created", "archived")
    def as_text(self, value: datetime | None) -> str | None:
        return value and value.isoformat(timespec="milliseconds")


def session_body(row: SessionRow) -> dict[str, Any]:
    body = SessionBody(
        id=row.id,
        title=row.title,
        status=row.status.value,
        created=row.created_at,
        archived=row.archived_at,
    )
    return json.loads(body.model_dump_json(by_alias=True, exclude_none=True))
