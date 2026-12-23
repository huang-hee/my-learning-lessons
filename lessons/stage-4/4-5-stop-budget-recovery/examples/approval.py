"""一批四个调用，两个要用户确认：先停下，确认后接着跑。请求本机的模拟模型。"""

import asyncio
import json

import use_solution  # noqa: F401
from agent import run_agent
from chat import chat_model
from desk import Desk
from history import print_history
from lesson_kit import start_mock_llm
from state import Limits, Run, decide, start_run

CALLS = [
    {"name": "get_weather", "arguments": {"city": "上海"}},
    {"name": "get_salary", "arguments": {"name": "小林"}},
    {"name": "publish_notice", "arguments": {"text": "今天多云，照常上班"}},
    {"name": "save_draft", "arguments": {"text": "公告已发"}},
]


def executed(run: Run) -> str:
    return "、".join(row.label for row in run.ledger if row.kind != "model")


# region approval
async def main(base_url: str) -> None:
    model, desk = chat_model(base_url), Desk()
    run = start_run(f"[[scenario:call-tool]] {json.dumps(CALLS, ensure_ascii=False)}")

    await run_agent(run, model, desk, Limits())
    assert run.pending
    print(f"{run.status}：在等 {len(run.pending.waiting)} 个调用，执行过的工具：{executed(run)}")
    print(f"  历史还是 {len(run.messages)} 条，公告 {len(desk.notices)} 条")

    salary, notice = run.pending.waiting
    decide(run, salary, approved=False)  # 用户不让查工资
    decide(run, notice, approved=True)  # 用户点了「发布」
    await run_agent(run, model, desk, Limits())
    print(f"{run.status}：公告 {len(desk.notices)} 条，执行过的工具：{executed(run)}")
    print_history(run.messages, start=3)


# endregion approval


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
