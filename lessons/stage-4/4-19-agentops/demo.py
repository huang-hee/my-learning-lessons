"""一次任务的步骤树，和一批任务的指标。检查参考答案或学习者写的代码。"""

import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "examples"))

import use_solution  # noqa: F401, E402
from agent import run_traced  # noqa: E402
from metrics import summarize  # noqa: E402
from one_run import main as one_run  # noqa: E402
from pretend import PROMPTS, SlowDesk, new_run, pretend  # noqa: E402
from state import Limits  # noqa: E402
from store import group_tasks  # noqa: E402
from tracing import Span  # noqa: E402
from view import summary_lines  # noqa: E402


async def many(url: str) -> list[Span]:
    """问 40 次，每 10 次里有一次模型服务一直报错。"""
    spans: list[Span] = []
    async with asyncio.TaskGroup() as group:
        for number in range(40):
            stumbles = ["server-error"] * 3 if number % 10 == 0 else []
            run = new_run("成都今天天气怎么样？", "prompt-v1")
            model = pretend(url, PROMPTS["prompt-v1"], stumbles)
            limits = Limits(retries=1)
            group.create_task(run_traced(run, model, SlowDesk(), limits, spans.extend))
    return spans


async def main(url: str) -> None:
    print("第 1 幕　这一次任务，时间和钱花在哪一步")
    await one_run(url, None)
    print("\n第 2 幕　40 次任务合起来看")
    print("\n".join(summary_lines(summarize(group_tasks(await many(url))))))


if __name__ == "__main__":
    if os.environ.get("LESSON_MOCK_LLM") != "1":
        raise SystemExit("本示例只连接课程命令启动的本地模拟模型。请运行 pnpm lesson demo 4.19。")
    asyncio.run(main(os.environ["LLM_BASE_URL"]))
