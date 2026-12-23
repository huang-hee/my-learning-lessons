"""费用为什么翻倍：同样的 20 个问题，有人在系统提示词的开头加上了当前时间。"""

import asyncio
from collections.abc import Callable
from datetime import datetime, timedelta

import use_solution  # noqa: F401
from agent import run_traced
from metrics import Metrics, summarize
from pretend import PROMPTS, PromptCache, SlowDesk, mock_url, new_run, pretend
from state import Limits
from store import group_tasks
from tracing import Span
from view import spend_lines, tree_lines, yuan

# region prompts
GUIDE = PROMPTS["prompt-v3"] + "\n" + "- 按公司的差旅、报销、假期制度回答，引用条款编号。\n" * 40
START = datetime(2030, 1, 7, 9, 0)


def last_week(number: int) -> str:
    return GUIDE


def this_week(number: int) -> str:
    return f"现在是 {START + timedelta(minutes=number):%Y-%m-%d %H:%M}。\n{GUIDE}"


# endregion prompts


async def week(url: str, prompt: Callable[[int], str], version: str) -> Metrics:
    cache, spans = PromptCache(), list[Span]()
    for number in range(20):
        run = new_run("上海今天天气怎么样？", "prompt-v3")
        run.messages[0]["content"] = prompt(number)
        model = pretend(url, PROMPTS["prompt-v3"], cache=cache)
        await run_traced(run, model, SlowDesk(), Limits(), spans.extend, prompt_version=version)
    tasks = group_tasks(spans)
    print("  最后一次任务")
    print("\n".join(f"  {line}" for line in tree_lines(tasks[-1])))
    return summarize(tasks)


async def main(url: str) -> None:
    for title, prompt, version in (("上周", last_week, "v7"), ("这周", this_week, "v8")):
        print(title)
        metrics = await week(url, prompt, version)
        print(f"  20 次任务，每次 {yuan(metrics.cost_per_task)}，钱花在")
        print("\n".join(f"  {line}" for line in spend_lines(metrics)))


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
