"""只凭事件重建运行，和引擎手里的那一份逐个字段比。不请求模型。"""

import asyncio
import copy
import dataclasses

import use_solution  # noqa: F401
from engine import run_graph
from graph import (
    Event,
    NodeError,
    Run,
    Values,
    cancel,
    decide,
    dump_run,
    load_run,
    recover,
    release,
    replay,
    retry,
    start_run,
)
from show_graph import GRAPH, REPORT, TYPES
from workflow import EvidenceSet, Source

from agents import writer_agent
from nodes import node_types

INPUT: Values = {"request": {"topic": "差旅报销", "mode": "compare"}}


# region check
def check(title: str, run: Run, events: list[Event], workflow=REPORT) -> None:  # type: ignore[no-untyped-def]
    seen = replay(workflow.graph, events)
    if seen != run:
        raise SystemExit(f"{title}：回放得到的和引擎的不一样\n{seen}\n{run}")
    print(f"{title}：{len(events)} 个事件，最后是 {events[-1]['type']}，回放一致")


# endregion check


def recorder() -> tuple[list[Event], object]:
    events: list[Event] = []
    return events, lambda event: events.append(copy.deepcopy(event))


async def slow(topic: str, source: Source) -> EvidenceSet:
    await asyncio.sleep(3600)
    return ()


async def main() -> None:
    for approved in (True, False):
        events, emit = recorder()
        run = await run_graph(start_run(REPORT, INPUT), REPORT, TYPES, emit)
        decide(run, "review", approved, emit)
        await run_graph(run, REPORT, TYPES, emit)
        check("同意" if approved else "拒绝", run, events)

    async def closed(params: Values, inputs: Values, key: str) -> Values:
        raise NodeError("board_closed", "公告板在维护")

    events, emit = recorder()
    types = {**TYPES, "publish": dataclasses.replace(TYPES["publish"], run=closed)}
    run = await run_graph(start_run(REPORT, INPUT), REPORT, types, emit)
    decide(run, "review", True, emit)
    await run_graph(run, REPORT, types, emit)
    check("发布失败", run, events)
    events, emit = recorder()
    again = await run_graph(retry(run, []), REPORT, TYPES, emit)
    check("重试", again, events)

    events, emit = recorder()
    run = await run_graph(start_run(REPORT, INPUT), REPORT, TYPES, emit)
    cancel(run, emit)
    check("等确认时取消", run, events)

    stuck = node_types(slow, writer_agent)
    events, emit = recorder()
    run = start_run(REPORT, INPUT)
    task = asyncio.create_task(run_graph(run, REPORT, stuck, emit))
    await asyncio.sleep(0.05)
    left_over, saved = load_run(dump_run(run)), copy.deepcopy(events)  # 进程没了，只剩存下来的
    task.cancel()
    await asyncio.wait({task})
    check("调研时取消", run, events)
    recover(left_over, REPORT, TYPES, saved.append)
    check("调研时重启", left_over, saved)

    events, emit = recorder()
    trouble = [3]  # 收到第 3 个事件时存不进去，之后又好了

    def flaky(event: Event) -> None:
        if event["seq"] in trouble:
            trouble.clear()
            raise OSError("数据库断开")
        emit(event)

    run = await run_graph(start_run(REPORT, INPUT), REPORT, TYPES, flaky)
    check("存事件时出错", run, events)

    nodes = [node for node in GRAPH["nodes"] if node["id"] == "ask"]
    nodes += [{**nodes[0], "id": id_, "kind": "approval"} for id_ in ("money", "law")]
    edges = [
        {"id": f"link-{id_}", "source": "ask", "sourceHandle": "request"}
        | {"target": id_, "targetHandle": "item"}
        for id_ in ("money", "law")
    ]
    two = release("two-reviews", 1, {"version": 2, "nodes": nodes, "edges": edges}, TYPES)
    events, emit = recorder()
    run = await run_graph(start_run(two, INPUT), two, TYPES, emit)
    decide(run, "money", True, emit)
    check(f"两处确认，决定了一处，运行是 {run.status}", run, events, two)
    decide(run, "law", True, emit)
    await run_graph(run, two, TYPES, emit)
    check("两处都决定了", run, events, two)


if __name__ == "__main__":
    import logging

    logging.disable(logging.CRITICAL)
    asyncio.run(main())
