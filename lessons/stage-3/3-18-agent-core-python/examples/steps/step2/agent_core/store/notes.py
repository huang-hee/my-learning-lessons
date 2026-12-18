from dataclasses import dataclass

from agent_core.db.transaction import Database


@dataclass(frozen=True, slots=True)
class Note:
    id: str
    owner: str
    run_id: str
    title: str
    content: str
    created_at: str


def insert_note(db: Database, note: Note) -> None:
    db.execute(
        """INSERT INTO notes (id, owner, run_id, title, content, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (note.id, note.owner, note.run_id, note.title, note.content, note.created_at),
    )
