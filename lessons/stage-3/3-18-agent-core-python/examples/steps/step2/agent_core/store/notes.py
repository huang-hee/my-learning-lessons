import sqlite3
from dataclasses import dataclass

from agent_core.db.rows import text
from agent_core.db.transaction import Database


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
    db.execute(
        """INSERT INTO notes (id, owner, run_id, title, content, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (note.id, note.owner, note.run_id, note.title, note.content, note.created_at),
    )


def find_note(db: Database, id: str, owner: str) -> Note | None:
    """按 id 和归属一起查：别人的笔记和不存在的笔记对调用方来说没有区别。"""
    row = db.execute("SELECT * FROM notes WHERE id = ? AND owner = ?", (id, owner)).fetchone()
    return None if row is None else to_note(row)


def list_notes(db: Database, owner: str, *, after: str | None, limit: int) -> list[Note]:
    """某个调用方的笔记，按写入顺序。

    rowid 随写入递增（笔记只增不删）。不按 created_at 排序：同一毫秒写入的几条分不出先后。
    """
    rows = db.execute(
        """SELECT * FROM notes
           WHERE owner = ? AND rowid > COALESCE((SELECT rowid FROM notes WHERE id = ?), 0)
           ORDER BY rowid LIMIT ?""",
        (owner, after, limit),
    )
    return [to_note(row) for row in rows]


# endregion 笔记


def to_note(row: sqlite3.Row) -> Note:
    return Note(
        id=text(row, "id"),
        owner=text(row, "owner"),
        run_id=text(row, "run_id"),
        title=text(row, "title"),
        content=text(row, "content"),
        created_at=text(row, "created_at"),
    )
