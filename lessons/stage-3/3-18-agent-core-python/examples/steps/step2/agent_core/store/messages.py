import sqlite3
from dataclasses import dataclass
from typing import Literal

from agent_core.db.rows import nullable_text, text
from agent_core.db.transaction import Database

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
    db.execute(
        """INSERT INTO messages
             (id, session_id, run_id, position, role, content, tool_call_id, tool_name, created_at)
           VALUES (?, ?, ?,
                   (SELECT COALESCE(MAX(position), 0) + 1 FROM messages WHERE session_id = ?),
                   ?, ?, ?, ?, ?)""",
        (
            message.id,
            message.session_id,
            message.run_id,
            message.session_id,
            message.role,
            message.content,
            message.tool_call_id,
            message.tool_name,
            message.created_at,
        ),
    )


def list_messages(db: Database, session_id: str) -> list[Message]:
    rows = db.execute(
        "SELECT * FROM messages WHERE session_id = ? ORDER BY position", (session_id,)
    )
    return [to_message(row) for row in rows]


# endregion 会话消息

ROLES: dict[str, MessageRole] = {"user": "user", "assistant": "assistant", "tool": "tool"}


def to_message(row: sqlite3.Row) -> Message:
    return Message(
        id=text(row, "id"),
        session_id=text(row, "session_id"),
        run_id=text(row, "run_id"),
        # 查表而不是直接断言类型：库里的值不在取值范围内时立即报错
        role=ROLES[text(row, "role")],
        content=text(row, "content"),
        created_at=text(row, "created_at"),
        tool_call_id=nullable_text(row, "tool_call_id"),
        tool_name=nullable_text(row, "tool_name"),
    )
