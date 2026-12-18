# 沿用 2.7 的游标格式。
import base64
import binascii
import json
import re
from dataclasses import dataclass
from datetime import datetime

from session_app.domain import to_iso

BASE64URL = re.compile(r"[A-Za-z0-9_-]+")


@dataclass(frozen=True)
class CursorPosition:
    updated_at: datetime
    id: str


def encode_cursor(position: CursorPosition) -> str:
    body = json.dumps({"u": to_iso(position.updated_at), "i": position.id}, separators=(",", ":"))
    return base64.urlsafe_b64encode(body.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> CursorPosition | None:
    if not BASE64URL.fullmatch(cursor):
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded))
        if not isinstance(data, dict):
            return None
        time, session_id = data.get("u"), data.get("i")
        if not isinstance(time, str) or not isinstance(session_id, str) or not session_id:
            return None
        updated_at = datetime.fromisoformat(time)
        if updated_at.tzinfo is None or to_iso(updated_at) != time:
            return None
    except (ValueError, binascii.Error, OverflowError, RecursionError):
        return None
    return CursorPosition(updated_at, session_id)
