# region types
from typing import TypedDict

from policy_cache import PolicyCache
from session_data import ChatSession, CursorPosition, encode_cursor, to_iso
from stats_source import StatsSource


class SessionRow(TypedDict):
    id: str
    title: str
    created_at: str
    updated_at: str
    message_count: int
    label: str | None
    featured: bool


class SessionPage(TypedDict):
    sessions: list[SessionRow]
    next_cursor: str | None


def format_row(
    session: ChatSession, count: int, label: str | None, featured_min: int
) -> SessionRow:
    return {
        "id": session.id,
        "title": session.title,
        "created_at": to_iso(session.created_at),
        "updated_at": to_iso(session.updated_at),
        "message_count": count,
        "label": label,
        "featured": count >= featured_min,
    }


# endregion types


def same_session(label_id: str, session_id: str) -> bool:
    return label_id == session_id


def find_label(labels: list[tuple[str, str]], session_id: str) -> str | None:
    for label_id, text in labels:
        if same_session(label_id, session_id):
            return text
    return None


class StatsService:
    def __init__(self, source: StatsSource, policy: PolicyCache) -> None:
        self.source = source
        self.policy = policy

    # region list
    async def list(self, owner_id: str, *, limit: int, before: str | None = None) -> SessionPage:
        page = await self.source.list_by_owner(owner_id, limit=limit + 1, before=before)
        sessions = page[:limit]
        last = sessions[-1] if len(page) > limit else None
        next_cursor = encode_cursor(CursorPosition(last.updated_at, last.id)) if last else None
        if not sessions:
            return {"sessions": [], "next_cursor": next_cursor}
        labels = await self.source.list_labels([session.id for session in sessions])
        rows: list[SessionRow] = []
        for session in sessions:
            messages = await self.source.list_messages(session.id)
            label = find_label(labels, session.id)
            featured_min = await self.policy.get(owner_id)
            rows.append(format_row(session, len(messages), label, featured_min))
        return {"sessions": rows, "next_cursor": next_cursor}

    # endregion list
