"""模拟线上的一段时间：真的跑 160 次任务，算指标，看采样和告警。"""

import asyncio
import random
import time
from dataclasses import replace

import use_solution  # noqa: F401
from agent import run_traced
from metrics import Metrics, summarize
from ops import RULES, check_alerts, keep, pick_version
from pretend import PROMPTS, SlowDesk, mock_url, new_run, pretend
from state import Limits
from store import Task, group_tasks, recent
from tracing import Span
from view import percent, summary_lines, yuan

QUESTIONS = ("上海今天天气怎么样？", "12+30 等于多少？", "成都今天天气怎么样？", "帮我查张三的病历")
WEIGHTS = (50, 25, 20, 5)


# region traffic
async def traffic(url: str, count: int, *, broken: float, percent: float = 0) -> list[Task]:
    """count 个用户各问一次。broken 是模型服务出故障的比例，percent 是灰度给新版的比例。"""
    chance = random.Random(count)
    spans: list[Span] = []
    gate = asyncio.Semaphore(20)

    async def one(number: int) -> None:
        user, question = f"user-{number}", chance.choices(QUESTIONS, WEIGHTS)[0]
        version = "prompt-v3" if pick_version(user, "v3", percent) == "new" else "prompt-v1"
        stumbles = ["server-error"] * 3 if chance.random() < broken else []
        run, model = new_run(question, version), pretend(url, PROMPTS[version], stumbles)
        async with gate:
            limits = Limits(retries=1)
            await run_traced(run, model, SlowDesk(), limits, spans.extend, prompt_version=version)

    async with asyncio.TaskGroup() as group:
        for number in range(count):
            group.create_task(one(number))
    return group_tasks(spans)


# endregion traffic


def show(title: str, metrics: Metrics) -> None:
    print(title)
    print("\n".join(f"  {line}" for line in summary_lines(metrics)))


async def main(url: str) -> None:
    # region summary
    usual = await traffic(url, 160, broken=0.03)
    show("平时", summarize(usual))
    # endregion summary

    # region sampled
    kept = [task for task in usual if keep(task, 0.1)]
    print(f"\n采样后留下 {len(kept)} 次。用它们算出的失败率：", end="")
    print(percent(summarize(kept).failure_rate))
    # endregion sampled

    # region alerts
    print("\n告警")
    normal = summarize(usual)
    for count, broken in ((8, 0.5), (60, 0.04), (60, 0.5)):
        tasks = recent(
            await traffic(url, count, broken=broken), until_ms=time.time() * 1000, minutes=5
        )
        window = summarize(tasks)
        print(
            f"  最近 5 分钟 {window.settled} 次，失败 {percent(window.failure_rate)}："
            f"{check_alerts(window, normal) or '不告警'}"
        )
    # endregion alerts

    # region rollout
    print("\n灰度 30%")
    tasks = await traffic(url, 200, broken=0.03, percent=30)
    old, new = (
        summarize([task for task in tasks if task.about("prompt_version") == version])
        for version in ("prompt-v1", "prompt-v3")
    )
    for version, group in (("旧版", old), ("新版", new)):
        failed = round((group.failure_rate or 0) * group.settled)
        print(f"  {version} {group.settled} 次，失败 {failed} 次，", end="")
        print(f"P95 {group.p95_ms:.0f} ms，每次 {yuan(group.cost_per_task)}")
    strict = [replace(rule, min_tasks=200) for rule in RULES]
    print(f"  至少 20 次就下结论：{check_alerts(new, old) or '不回滚'}")
    print(f"  至少 200 次才下结论：{check_alerts(new, old, strict) or '不回滚'}")
    # endregion rollout


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
