import base64
import binascii
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime


@dataclass(frozen=True)
class ChatSession:
    id: str
    owner_id: str
    title: str
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class CursorPosition:
    updated_at: datetime
    id: str


def to_iso(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="milliseconds").removesuffix("+00:00") + "Z"


def encode_cursor(position: CursorPosition) -> str:
    raw = json.dumps({"u": to_iso(position.updated_at), "i": position.id}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> CursorPosition | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", cursor):
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        body = json.loads(base64.urlsafe_b64decode(padded))
        if not isinstance(body, dict):
            return None
        stamp, session_id = body.get("u"), body.get("i")
        if not isinstance(stamp, str) or not isinstance(session_id, str) or not session_id:
            return None
        moment = datetime.fromisoformat(stamp)
        if moment.tzinfo is None or to_iso(moment) != stamp:
            return None
    except (ValueError, OverflowError, binascii.Error, RecursionError):
        return None
    return CursorPosition(moment, session_id)
