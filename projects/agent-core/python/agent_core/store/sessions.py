import sqlite3
from dataclasses import dataclass

from agent_core.db.rows import text
from agent_core.db.transaction import Database


@dataclass(frozen=True, slots=True)
class Session:
    id: str
    owner: str
    created_at: str


# region 会话
def insert_session(db: Database, session: Session) -> None:
    db.execute(
        "INSERT INTO sessions (id, owner, created_at) VALUES (?, ?, ?)",
        (session.id, session.owner, session.created_at),
    )


def find_session(db: Database, session_id: str, owner: str) -> Session | None:
    """按 id 和归属一起查：别人的会话和不存在的会话对调用方来说没有区别。"""
    row = db.execute(
        "SELECT * FROM sessions WHERE id = ? AND owner = ?", (session_id, owner)
    ).fetchone()
    return None if row is None else to_session(row)


# endregion 会话


def to_session(row: sqlite3.Row) -> Session:
    return Session(id=text(row, "id"), owner=text(row, "owner"), created_at=text(row, "created_at"))
