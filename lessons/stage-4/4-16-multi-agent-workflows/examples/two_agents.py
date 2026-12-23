"""调研和写作换成两个真正的 Agent，工作流一行不改。请求本机的模拟模型。"""

import asyncio

import use_solution  # noqa: F401
from engine import run_graph
from graph import start_run
from lesson_kit import start_mock_llm
from show_graph import REPORT
from workflow import Request, run_workflow

from nodes import node_types
from real_agents import CUES, make_researcher, make_writer
from roles import Studio, print_history


# region play
async def main(base_url: str) -> None:
    studio = Studio(base_url, CUES)
    research, write = make_researcher(studio), make_writer(studio)
    report = await run_workflow(Request("差旅报销", "compare"), research, write)

    print(f"三个角色各有各的历史，一共请求模型 {studio.meter.requests} 次")
    for name, work in studio.runs:
        print(name)
        print_history(work.messages, start=1)
    print("交付的稿件")
    for item in report.items:
        print(f"- {item.text} [{item.source}]")

    types = node_types(research, write)  # 同一张图，登记表里换成这两个角色
    run = start_run(REPORT, {"request": {"topic": "差旅报销", "mode": "compare"}})
    await run_graph(run, REPORT, types, lambda event: None)
    print(f"交给图执行器，停在 {run.status}，等人确认")


# endregion play

if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
