"""采样要等整次任务不会再接着跑时再判断。每停一次就判断一次，会只留下半份。"""

import asyncio
from collections.abc import Sequence

import use_solution  # noqa: F401
from agent import run_traced
from ops import keep
from pretend import PROMPTS, SlowDesk, mock_url, new_run, pretend
from state import Limits, decide
from store import group_tasks
from tracing import Export, Span


# region sampler
class Sampler:
    """放在 run_traced 和 JsonlFile.write 之间。同一次任务的各段一起留，或者一起丢。"""

    def __init__(self, rate: float, write: Export) -> None:
        self.rate, self.write = rate, write
        self.held: dict[str, list[Span]] = {}  # 还没决定的，按 run_id
        self.decided: dict[str, bool] = {}

    def __call__(self, spans: list[Span]) -> None:
        run_id = spans[0].run_id
        if run_id in self.decided:  # 决定过了，后面的跟着走
            if self.decided[run_id]:
                self.write(spans)
            return
        self.held.setdefault(run_id, []).extend(spans)
        if group_tasks(self.held[run_id])[0].status == "completed":
            self.decide(run_id)  # 只有完成的一定不会再接着跑

    def close(self, before_ms: float) -> None:
        """定时调用。最后一次停下早于 before_ms 的，当作不会再接着跑。"""
        for run_id, spans in list(self.held.items()):
            if group_tasks(spans)[0].ended_at_ms < before_ms:
                self.decide(run_id)

    def decide(self, run_id: str) -> None:
        task = group_tasks(self.held.pop(run_id))[0]
        self.decided[run_id] = keep(task, self.rate)
        if self.decided[run_id]:
            self.write(list(task.spans))


# endregion sampler


async def confirmed(url: str, export: Export) -> None:
    """第一段有一次请求失败，重试成功，停下来等确认；第二段一切顺利。"""
    run = new_run("发公告：周五停电", "prompt-v3")
    model = pretend(url, PROMPTS["prompt-v3"], stumbles=["server-error"])
    await run_traced(run, model, SlowDesk(), Limits(), export)
    assert run.pending is not None
    decide(run, run.pending.waiting[0], True, by="user-7")
    await run_traced(run, model, SlowDesk(), Limits(), export)


async def retried(url: str, export: Export) -> None:
    """第一段重试用完，失败了；用户点了重试，第二段一切顺利。"""
    run = new_run("成都今天天气怎么样？", "prompt-v3")
    model = pretend(url, PROMPTS["prompt-v3"], stumbles=["server-error"] * 2)
    limits = Limits(retries=1)
    await run_traced(run, model, SlowDesk(), limits, export)
    await run_traced(run, model, SlowDesk(), limits, export)


async def main(url: str) -> None:
    def each_time(spans: list[Span]) -> None:
        if keep(group_tasks(spans)[0], 0):
            half.extend(spans)

    for title, scene in (("等确认之后接着跑", confirmed), ("失败之后接着跑", retried)):
        half: list[Span] = []
        whole: list[Span] = []
        await scene(url, each_time)
        await scene(url, Sampler(0, whole.extend))
        print(f"{title}，每停一次就判断：{count(half)}")
        print(f"{title}，整次一起判断：{count(whole)}")


def count(spans: Sequence[Span]) -> str:
    task = group_tasks(spans)[0]
    return f"留下 {len(task.segments)} 段，看到的结果是 {task.status}"


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
