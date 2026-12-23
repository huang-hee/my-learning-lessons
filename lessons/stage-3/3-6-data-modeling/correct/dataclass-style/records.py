"""数据库里的一行会话，用属性读取。练习里不用改这个文件。"""

from dataclasses import dataclass
from datetime import datetime
from enum import Enum
from uuid import UUID


class SessionStatus(Enum):
    ACTIVE = "active"
    ARCHIVED = "archived"


@dataclass(frozen=True, slots=True, kw_only=True)
class SessionRow:
    id: UUID
    owner_id: str
    title: str
    status: SessionStatus
    created_at: datetime
    archived_at: datetime | None = None
