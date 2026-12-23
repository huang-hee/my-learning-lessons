from dataclasses import asdict

from pydantic import BaseModel, ValidationError
from records import SessionRow


class ChatRequest(BaseModel):
    session_id: str | None = None
    max_steps: int = 8
    messages: list[dict[str, object]]


def parse_chat_request(raw_body: str) -> ChatRequest | list[str]:
    try:
        return ChatRequest.model_validate_json(raw_body)
    except ValidationError:
        return ["请求体不合法"]


def session_body(row: SessionRow) -> dict[str, object]:
    return asdict(row)
