import asyncio
import json
from collections.abc import Callable
from time import monotonic
from typing import NamedTuple

from stats_source import StatsSource


class Rule(NamedTuple):
    value: int
    expires_at: float


class SharedRead:
    def __init__(self, task: "asyncio.Task[int]") -> None:
        self.task = task
        self.waiters = 0


def parse_policy(raw: str) -> int:
    payload: object = json.loads(raw)
    if not isinstance(payload, dict):
        raise ValueError("规则必须是 JSON 对象")
    threshold = payload.get("featured_min")
    if type(threshold) is not int or threshold < 0:
        raise ValueError("featured_min 必须是非负整数")
    return threshold


class PolicyCache:
    """没有人等了就取消读取，省下数据源的工作。"""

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
        self.rules: dict[str, Rule] = {}
        self.reads: dict[str, SharedRead] = {}

    async def get(self, owner_id: str) -> int:
        rule = self.rules.pop(owner_id, None)
        if rule is not None and self.now() < rule.expires_at:
            self.rules[owner_id] = rule
            return rule.value

        shared = self.reads.get(owner_id)
        if shared is None:
            shared = SharedRead(asyncio.create_task(self.read(owner_id)))
            self.reads[owner_id] = shared
        shared.waiters += 1
        try:
            return await asyncio.shield(shared.task)
        finally:
            shared.waiters -= 1
            if shared.waiters == 0:
                shared.task.cancel()
                if self.reads.get(owner_id) is shared:
                    del self.reads[owner_id]

    async def read(self, owner_id: str) -> int:
        value = parse_policy(await self.source.load_policy(owner_id))
        self.rules[owner_id] = Rule(value, self.now() + self.ttl)
        if len(self.rules) > self.capacity:
            self.rules.pop(next(iter(self.rules)))
        return value
