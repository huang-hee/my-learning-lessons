import sqlite3
from dataclasses import dataclass

from agent_core.db.transaction import Database
from agent_core.todo import unfinished


@dataclass(frozen=True, slots=True)
class Session:
    id: str
    owner: str
    created_at: str


# region 会话
def insert_session(db: Database, session: Session) -> None:
    raise unfinished(1, "store/sessions.py 的 insert_session")


def find_session(db: Database, session_id: str, owner: str) -> Session | None:
    """按 id 和归属一起查：别人的会话和不存在的会话对调用方来说没有区别。"""
    raise unfinished(1, "store/sessions.py 的 find_session")


# endregion 会话


def to_session(row: sqlite3.Row) -> Session:
    raise unfinished(1, "store/sessions.py 的 to_session")
