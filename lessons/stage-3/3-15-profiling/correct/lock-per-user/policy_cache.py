import asyncio
import json
from collections import OrderedDict, defaultdict
from collections.abc import Callable
from time import monotonic

from stats_source import StatsSource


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
        self.source = source
        self.ttl = ttl
        self.capacity = capacity
        self.now = now
        self.values: OrderedDict[str, tuple[int, float]] = OrderedDict()
        self.locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self.running: set[asyncio.Task[int]] = set()

    def cached(self, owner_id: str) -> int | None:
        if owner_id not in self.values:
            return None
        value, expires_at = self.values[owner_id]
        if expires_at <= self.now():
            return None
        self.values.move_to_end(owner_id)
        return value

    async def get(self, owner_id: str) -> int:
        value = self.cached(owner_id)
        if value is not None:
            return value
        # 排队和读取都放在独立的任务里，发起它的请求被取消也不会松开锁
        task = asyncio.create_task(self.load_once(owner_id))
        self.running.add(task)
        task.add_done_callback(self.finish)
        return await asyncio.shield(task)

    async def load_once(self, owner_id: str) -> int:
        async with self.locks[owner_id]:
            value = self.cached(owner_id)
            if value is None:
                value = parse_policy(await self.source.load_policy(owner_id))
                self.values[owner_id] = (value, self.now() + self.ttl)
                self.values.move_to_end(owner_id)
                while len(self.values) > self.capacity:
                    self.values.popitem(last=False)
            return value

    def finish(self, task: "asyncio.Task[int]") -> None:
        self.running.discard(task)
        if not task.cancelled():
            task.exception()
