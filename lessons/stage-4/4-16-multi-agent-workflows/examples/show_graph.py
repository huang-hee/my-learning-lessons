"""把调研写作的流程交给图执行器：分支、并行、汇合、等人确认。不请求模型。"""

import asyncio
import json

import use_solution
from engine import run_graph
from graph import Event, Run, check_graph, decide, release, start_run

from agents import research_agent, writer_agent
from nodes import BOARD, node_types

# region load
TYPES = node_types(research_agent, writer_agent)
GRAPH = json.loads((use_solution.LESSON / "report.json").read_text(encoding="utf-8"))
REPORT = release("travel-report", 3, GRAPH, TYPES)
# endregion load


def show(event: Event) -> None:
    data = event["data"]
    detail = data.get("node_id", "")
    if event["type"] == "node.completed":
        detail += f" 输出端口 {'、'.join(data['outputs'])}"
    print(f"  {event['seq']:>2} {event['type']} {detail}")


def statuses(run: Run) -> str:
    return "，".join(f"{node_id} {state.status}" for node_id, state in run.nodes.items())


# region play
async def main() -> None:
    print("定义的问题：", check_graph(GRAPH, TYPES) or "没有")
    for mode in ("brief", "compare"):
        run = start_run(REPORT, {"request": {"topic": "差旅报销", "mode": mode}})
        print(f"\n{mode}")
        await run_graph(run, REPORT, TYPES, show)
        print(f"  停在 {run.status}，公告 {len(BOARD)} 条")

        decide(run, "review", mode == "compare", show)  # 速览不同意，对照同意
        await run_graph(run, REPORT, TYPES, show)
        print(f"  {run.status}，公告 {len(BOARD)} 条，输出 {run.output}")
        print(f"  {statuses(run)}")


# endregion play


if __name__ == "__main__":
    asyncio.run(main())
