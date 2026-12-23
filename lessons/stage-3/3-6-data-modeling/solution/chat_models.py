# #region base
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel
from records import SessionRow, SessionStatus


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, validate_by_name=True)


# #endregion base


# #region request
class RequestModel(ApiModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)


class ToolCallBody(RequestModel):
    id: str
    name: Annotated[str, Field(min_length=1)]
    arguments: str


class ChatMessage(RequestModel):
    role: Literal["user", "assistant"]
    content: Annotated[str, Field(max_length=8000)]
    tool_calls: list[ToolCallBody] = Field(default_factory=list)


class ChatRequest(RequestModel):
    session_id: UUID | None = None
    max_steps: Annotated[int, Field(ge=1, le=20)] = 8
    messages: Annotated[list[ChatMessage], Field(min_length=1)]


# #endregion request


# #region parse
def parse_chat_request(raw_body: str) -> ChatRequest | list[str]:
    try:
        return ChatRequest.model_validate_json(raw_body)
    except ValidationError as error:
        return [
            f"{'.'.join(map(str, issue['loc'])) or '请求体'}：{issue['msg']}"
            for issue in error.errors(include_url=False, include_input=False)
        ]


# #endregion parse


# #region response
class SessionBody(ApiModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    status: SessionStatus
    created_at: AwareDatetime
    archived_at: AwareDatetime | None = None


def session_body(row: SessionRow) -> dict[str, object]:
    return SessionBody.model_validate(row).model_dump(mode="json", by_alias=True, exclude_none=True)


# #endregion response
