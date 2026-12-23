import asyncio
import json
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from random import Random

from session_data import ChatSession, decode_cursor


class StatsSource:
    def __init__(self) -> None:
        self.sessions: list[ChatSession] = []
        self.messages: dict[str, list[str]] = {}
        self.labels: dict[str, str] = {}
        self.policies: dict[str, str] = {}
        self.calls: Counter[str] = Counter()

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]:
        self.calls["list_by_owner"] += 1
        position = decode_cursor(before) if before is not None else None
        rows = (session for session in self.sessions if session.owner_id == owner_id)
        if position is not None:
            rows = (
                session
                for session in rows
                if (session.updated_at, session.id) < (position.updated_at, position.id)
            )
        return sorted(rows, key=lambda session: (session.updated_at, session.id), reverse=True)[
            :limit
        ]

    async def list_messages(self, session_id: str) -> list[str]:
        self.calls["message_queries"] += 1
        return list(self.messages.get(session_id, []))

    async def count_messages(self, session_ids: Sequence[str]) -> dict[str, int]:
        self.calls["message_queries"] += 1
        return {session_id: len(self.messages.get(session_id, [])) for session_id in session_ids}

    async def list_labels(self, session_ids: Sequence[str]) -> list[tuple[str, str]]:
        self.calls["list_labels"] += 1
        return [
            (session_id, self.labels[session_id])
            for session_id in reversed(session_ids)
            if session_id in self.labels
        ]

    async def load_policy(self, owner_id: str) -> str:
        self.calls["load_policy"] += 1
        # 模拟请求让出事件循环，方便观察两个请求一起遇上缓存未命中。
        await asyncio.sleep(0)
        return self.policies.get(owner_id, '{"featured_min": 3}')


def make_source(size: int) -> StatsSource:
    source = StatsSource()
    epoch = datetime(2026, 1, 2, tzinfo=UTC)
    for owner_id, threshold in (("alice", 1), ("bob", 4)):
        source.policies[owner_id] = json.dumps({"featured_min": threshold})
        for i in range(size):
            session_id = f"ses_{owner_id}_{i:04}"
            moment = epoch + timedelta(seconds=i // 2)
            source.sessions.append(ChatSession(session_id, owner_id, f"会话 {i}", epoch, moment))
            source.messages[session_id] = ["消息"] * (i % 5)
            if i % 4:
                source.labels[session_id] = "项目" if i % 2 else "资料"
    return source


@dataclass(frozen=True)
class Sample:
    source: StatsSource
    size: int
    requests: int


def make_sample(seed: int) -> Sample:
    """按种子造一份样本：页大小、请求次数、哪些会话有标签都由种子决定，同一个种子每次都一样。"""
    rng = Random(seed)
    size = 60 + int(rng.random() * 40)
    requests = 3 + int(rng.random() * 4)
    source = make_source(size)
    coverage = 0.5 + rng.random() * 0.4
    for i in range(size):
        session_id = f"ses_alice_{i:04}"
        source.labels.pop(session_id, None)
        if rng.random() < coverage:
            source.labels[session_id] = "项目" if i % 2 else "资料"
    return Sample(source, size, requests)
