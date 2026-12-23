import asyncio
import json
from collections.abc import Callable
from time import monotonic

from stats_source import StatsSource


def parse_policy(raw: str) -> int:
    match json.loads(raw):
        case {"featured_min": int(value)} if not isinstance(value, bool) and value >= 0:
            return value
        case _:
            raise ValueError("featured_min 必须是非负整数")


class Loading:
    """一次读取和它的有效期；还没读完时有效期是空的，一直算有效。"""

    def __init__(self, task: "asyncio.Task[int]") -> None:
        self.task = task
        self.expires_at: float | None = None


class PolicyCache:
    def __init__(
        self,
        source: StatsSource,
        *,
        ttl: float = 30,
        capacity: int = 32,
        now: Callable[[], float] = monotonic,
    ) -> None:
        self.source, self.ttl, self.capacity, self.now = source, ttl, capacity, now
        self.items: dict[str, Loading] = {}

    async def get(self, owner_id: str) -> int:
        item = self.items.pop(owner_id, None)
        if item is None or (item.expires_at is not None and self.now() >= item.expires_at):
            item = Loading(asyncio.create_task(self.read(owner_id)))
            item.task.add_done_callback(lambda task, item=item: self.settle(owner_id, item))
        # dict 保留插入顺序，取出再放回就到了末尾
        self.items[owner_id] = item
        return await asyncio.shield(item.task)

    async def read(self, owner_id: str) -> int:
        return parse_policy(await self.source.load_policy(owner_id))

    def settle(self, owner_id: str, item: Loading) -> None:
        if item.task.cancelled() or item.task.exception() is not None:
            if self.items.get(owner_id) is item:
                del self.items[owner_id]
            return
        item.expires_at = self.now() + self.ttl
        while len(self.items) > self.capacity:
            del self.items[next(iter(self.items))]
