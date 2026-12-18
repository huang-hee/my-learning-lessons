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


def insert_note(db: Database, note: Note) -> None:
    raise unfinished(1, "store/notes.py 的 insert_note")
