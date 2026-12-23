import asyncio
import json
from collections.abc import Callable
from dataclasses import dataclass
from time import monotonic

from stats_source import StatsSource


@dataclass
class Entry:
    value: int
    expires_at: float
    last_used: int


def parse_policy(raw: str) -> int:
    payload: object = json.loads(raw)
    if not isinstance(payload, dict):
        raise ValueError("规则必须是 JSON 对象")
    threshold = payload.get("featured_min")
    if type(threshold) is not int or threshold < 0:
        raise ValueError("featured_min 必须是非负整数")
    return threshold


class PolicyCache:
    def __init__(
        self,
        source: StatsSource,
        *,
        ttl: float = 30,
        capacity: int = 32,
        now: Callable[[], float] = monotonic,
    ) -> None:
        self._source = source
        self._ttl = ttl
        self._capacity = capacity
        self._now = now
        self._clock = 0
        self._entries: dict[str, Entry] = {}
        self._waiting: dict[str, list[asyncio.Future[int]]] = {}
        self._readers: set[asyncio.Task[None]] = set()

    async def get(self, owner_id: str) -> int:
        self._clock += 1
        entry = self._entries.get(owner_id)
        if entry is not None and self._now() < entry.expires_at:
            entry.last_used = self._clock
            return entry.value

        # 每个等待者各拿一个 future，取消它只影响自己
        mine = asyncio.get_running_loop().create_future()
        if owner_id in self._waiting:
            self._waiting[owner_id].append(mine)
        else:
            self._waiting[owner_id] = [mine]
            reader = asyncio.create_task(self._read(owner_id))
            self._readers.add(reader)
            reader.add_done_callback(self._readers.discard)
        result: int = await mine
        return result

    async def _read(self, owner_id: str) -> None:
        try:
            value = parse_policy(await self._source.load_policy(owner_id))
        except Exception as error:
            for waiter in self._waiting.pop(owner_id):
                if not waiter.done():
                    waiter.set_exception(error)
            return
        self._entries[owner_id] = Entry(value, self._now() + self._ttl, self._clock)
        while len(self._entries) > self._capacity:
            oldest = min(self._entries, key=lambda key: self._entries[key].last_used)
            del self._entries[oldest]
        for waiter in self._waiting.pop(owner_id):
            if not waiter.done():
                waiter.set_result(value)
