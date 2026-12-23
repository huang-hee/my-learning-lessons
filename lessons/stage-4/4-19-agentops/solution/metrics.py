"""从追踪算指标：多少成功、多快、多贵。"""

# region imports
import math
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal

from store import Task
from tracing import Span

# endregion imports

# region prices
MILLION = 1_000_000
# 元 / 百万 token。原价是 4.1 的教学单价，读缓存 0.1 倍，写缓存 1.25 倍，见 4.6
PRICES = {
    "fresh": Decimal("2"),  # 没命中缓存的输入
    "cache_read": Decimal("0.2"),
    "cache_write": Decimal("2.5"),
    "output": Decimal("8"),
}
# endregion prices


# region metrics-type
@dataclass(frozen=True)
class Metrics:
    """比率都在 0 到 1 之间。没有样本或者不知道时是 None，不是 0。"""

    tasks: int  # 一共几次任务
    settled: int  # 其中有结论的，成功率、失败率、拒答率的分母
    success_rate: float | None
    failure_rate: float | None
    refusal_rate: float | None
    p50_ms: float | None  # 有结论的任务的耗时，不含等人
    p95_ms: float | None
    p50_wait_ms: float | None  # 等用户确认一次的耗时
    split: dict[str, int]  # 四种 token 各多少，键和 PRICES 一样
    tokens_per_task: float | None
    cost_per_task: Decimal | None  # 元，只含上报了用量的请求
    unreported: int  # 没有上报用量的请求有几次。不为 0 时，上面三项可能偏低
    tool_failure_rate: float | None


# endregion metrics-type


# region percentile
def percentile(values: Sequence[float], p: int) -> float | None:
    """第 p 百分位，最近排名法：排好序，取第 ⌈p% × 个数⌉ 个。"""
    if not values:
        return None
    ordered = sorted(values)
    rank = math.ceil(p * len(ordered) / 100)
    return ordered[max(rank, 1) - 1]


# endregion percentile


# region cost
def token_split(step: Span) -> dict[str, int] | None:
    """一次请求的 token 按单价分成四份。没有上报用量时不知道，返回 None。"""

    def count(key: str) -> int | None:
        value = step.attributes.get(key)
        return value if isinstance(value, int) else None

    total, output = count("input_tokens"), count("output_tokens")
    if total is None or output is None:
        return None
    read, write = count("cached_tokens") or 0, count("cache_write_tokens") or 0
    fresh = total - read - write
    return {"fresh": fresh, "cache_read": read, "cache_write": write, "output": output}


def cost_of(split: dict[str, int]) -> Decimal:
    """这些 token 一共多少元。"""
    return sum((split[key] * PRICES[key] for key in split), Decimal(0)) / MILLION


# endregion cost


# region summarize
def ratio(part: int, whole: int) -> float | None:
    return part / whole if whole else None


def summarize(tasks: Sequence[Task]) -> Metrics:
    """把一批任务汇总成一行指标。"""
    steps = [step for task in tasks for step in task.spans]
    settled = [task for task in tasks if task.settled]
    completed = sum(task.status == "completed" for task in settled)
    refused = sum(task.status == "refused" for task in settled)
    durations = [task.duration_ms for task in settled]
    waits = [step.duration_ms for step in steps if step.kind == "approval" and step.status == "ok"]
    tools = [step for step in steps if step.kind == "tool" and step.status != "cancelled"]

    requests = [step for step in steps if step.kind == "request"]
    splits = [split for step in requests if (split := token_split(step)) is not None]
    total = {key: sum(split[key] for split in splits) for key in PRICES}
    known = bool(tasks) and (bool(splits) or not requests)  # 发过请求却一次都没上报，就是不知道

    return Metrics(
        tasks=len(tasks),
        settled=len(settled),
        success_rate=ratio(completed, len(settled)),
        failure_rate=ratio(len(settled) - completed - refused, len(settled)),
        refusal_rate=ratio(refused, len(settled)),
        p50_ms=percentile(durations, 50),
        p95_ms=percentile(durations, 95),
        p50_wait_ms=percentile(waits, 50),
        split=total,
        tokens_per_task=sum(total.values()) / len(tasks) if known else None,
        cost_per_task=cost_of(total) / len(tasks) if known else None,
        unreported=len(requests) - len(splits),
        tool_failure_rate=ratio(sum(step.status == "error" for step in tools), len(tools)),
    )


# endregion summarize
