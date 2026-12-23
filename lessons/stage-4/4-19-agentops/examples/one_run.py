"""真的跑一次任务：第一次请求模型撞上 500，北京的天气服务断了一次，两个城市同时查。

后面写一个文件名，就把追踪追加进去，再用 view.py 看。默认用参考答案，前面加上
LESSON_TARGET=../../../workspace/4.19 就用自己写的代码。
"""

import asyncio
import sys
from pathlib import Path

import use_solution  # noqa: F401
from agent import run_traced
from pretend import PROMPTS, SlowDesk, mock_url, new_run, pretend
from state import Limits
from store import JsonlFile, Task, load
from tracing import Span
from view import tree_lines


# region run
async def main(url: str, path: Path | None) -> None:
    spans: list[Span] = []
    version = "prompt-v3"
    run = new_run("上海市和北京市今天天气怎么样？", version)
    model = pretend(url, PROMPTS[version], stumbles=["server-error"])
    desk = SlowDesk(faults={"get_weather": ["unreachable"]})
    export = JsonlFile(path).write if path else spans.extend
    await run_traced(run, model, desk, Limits(), export, prompt_version=version, model_name="mock")
    # endregion run

    steps = [step for step in load(path) if step.run_id == run.id] if path else spans
    print("\n".join(tree_lines(Task(run.id, tuple(steps)))) or "（还没有追踪）")
    print(f"回答：{run.answer}")

    if not steps:
        return

    # region ledger
    requests = [step for step in steps if step.kind == "request"]
    rows = [row for row in run.ledger if row.kind == "model"]
    print("\n账本和追踪对账")
    for row, step in zip(rows, requests, strict=True):
        usage = row.usage and (row.usage.input_tokens, row.usage.output_tokens)
        traced = (step.attributes.get("input_tokens"), step.attributes.get("output_tokens"))
        print(f"  账本 {row.status} {usage or '没有上报'}　追踪 {step.status} {traced}")
    # endregion ledger


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock, Path(sys.argv[1]) if len(sys.argv) > 1 else None))
