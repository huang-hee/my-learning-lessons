# region policy
import asyncio
import json
from collections import OrderedDict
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


# endregion policy


class PolicyCache:
    # region cache
    def __init__(
        self,
        source: StatsSource,
        *,
        ttl: float = 30,
        capacity: int = 32,
        now: Callable[[], float] = monotonic,
    ) -> None:
        if ttl <= 0 or capacity < 1:
            raise ValueError("ttl 和 capacity 必须大于零")
        self.source = source
        self.ttl = ttl
        self.capacity = capacity
        self.now = now
        self.entries: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self.inflight: dict[str, asyncio.Task[int]] = {}

    async def get(self, owner_id: str) -> int:
        entry = self.entries.get(owner_id)
        if entry is not None:
            expires_at, value = entry
            if self.now() < expires_at:
                self.entries.move_to_end(owner_id)
                return value
            del self.entries[owner_id]

        task = self.inflight.get(owner_id)
        if task is None:
            task = asyncio.create_task(self.load(owner_id))
            # 用了 eager_task_factory 时，任务可能在 create_task 里就跑完了，不用再登记
            if not task.done():
                self.inflight[owner_id] = task
            task.add_done_callback(self.consume_error)
        return await asyncio.shield(task)

    # endregion cache

    # region load
    async def load(self, owner_id: str) -> int:
        try:
            value = parse_policy(await self.source.load_policy(owner_id))
            self.entries[owner_id] = (self.now() + self.ttl, value)
            self.entries.move_to_end(owner_id)
            if len(self.entries) > self.capacity:
                self.entries.popitem(last=False)
            return value
        finally:
            self.inflight.pop(owner_id, None)

    @staticmethod
    def consume_error(task: asyncio.Task[int]) -> None:
        # 请求可能全取消了，仍要取出任务异常，避免事件循环收到无人处理的告警。
        if not task.cancelled():
            task.exception()

    # endregion load
