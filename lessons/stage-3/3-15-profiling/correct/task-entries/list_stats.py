import asyncio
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
        session_ids = [session.id for session in sessions]
        async with asyncio.TaskGroup() as group:
            label_task = group.create_task(self.source.list_labels(session_ids))
            count_task = group.create_task(self.source.count_messages(session_ids))
            policy_task = group.create_task(self.policy.get(owner_id))
        labels: dict[str, str] = {}
        for session_id, text in label_task.result():
            labels[session_id] = text
        counts, featured_min = count_task.result(), policy_task.result()
        rows = [
            format_row(session, counts.get(session.id, 0), labels.get(session.id), featured_min)
            for session in sessions
        ]
        return {"sessions": rows, "next_cursor": next_cursor}

    # endregion list
