import sqlite3
from dataclasses import dataclass
from typing import Literal

from agent_core.db.transaction import Database
from agent_core.todo import unfinished

type MessageRole = Literal["user", "assistant", "tool"]


@dataclass(frozen=True, slots=True)
class Message:
    id: str
    session_id: str
    run_id: str
    role: MessageRole
    content: str
    created_at: str
    tool_call_id: str | None = None
    tool_name: str | None = None


# region 会话消息
def insert_message(db: Database, message: Message) -> None:
    """position 取会话内当前最大值加一，消息按写入顺序排列。"""
    raise unfinished(1, "store/messages.py 的 insert_message")


def list_messages(db: Database, session_id: str) -> list[Message]:
    raise unfinished(1, "store/messages.py 的 list_messages")


# endregion 会话消息

ROLES: dict[str, MessageRole] = {"user": "user", "assistant": "assistant", "tool": "tool"}


def to_message(row: sqlite3.Row) -> Message:
    raise unfinished(1, "store/messages.py 的 to_message")
