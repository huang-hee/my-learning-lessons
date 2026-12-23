import sqlite3
from dataclasses import dataclass

from agent_core.db.transaction import Database
from agent_core.todo import unfinished


@dataclass(frozen=True, slots=True)
class Note:
    id: str
    owner: str
    run_id: str
    title: str
    content: str
    created_at: str


# region 笔记
def insert_note(db: Database, note: Note) -> None:
    raise unfinished(1, "store/notes.py 的 insert_note")


def find_note(db: Database, id: str, owner: str) -> Note | None:
    """按 id 和归属一起查：别人的笔记和不存在的笔记对调用方来说没有区别。"""
    raise unfinished(1, "store/notes.py 的 find_note")


def list_notes(db: Database, owner: str, *, after: str | None, limit: int) -> list[Note]:
    """某个调用方的笔记，按写入顺序取 after 之后的 limit 条；after 为 None 时从头开始。"""
    raise unfinished(1, "store/notes.py 的 list_notes")


# endregion 笔记


def to_note(row: sqlite3.Row) -> Note:
    raise unfinished(1, "store/notes.py 的 to_note")
