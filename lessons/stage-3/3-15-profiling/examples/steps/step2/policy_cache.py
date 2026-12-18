# region policy
import json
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
    def __init__(
        self,
        source: StatsSource,
        *,
        ttl: float = 30,
        capacity: int = 32,
        now: Callable[[], float] = monotonic,
    ) -> None:
        self.source = source

    async def get(self, owner_id: str) -> int:
        return parse_policy(await self.source.load_policy(owner_id))
