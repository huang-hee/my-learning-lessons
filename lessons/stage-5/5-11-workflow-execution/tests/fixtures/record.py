"""用 4.16 的执行器跑几次，把事件和每个事件之后的运行录下来，给判题用。

只用标准库，在本目录运行：python3 record.py。改了 4.16 的事件或运行的字段，要重新录。
"""

import asyncio
import itertools
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
SOLUTION = HERE.parents[2].parent / "stage-4/4-16-multi-agent-workflows/solution"
sys.path.insert(0, str(SOLUTION))

import graph as model  # noqa: E402
from engine import run_graph  # noqa: E402
from graph import NodeError, NodeType, Port, Run  # noqa: E402

clock = itertools.count(1)
numbers = itertools.count(1)


def tick() -> str:
    """每次往后走半秒，录出来的时间每次都一样。"""
    half = next(clock)
    return f"2026-09-01T08:{half // 120:02}:{half // 2 % 60:02}.{half % 2 * 500:03}Z"


model.now = tick
model.new_id = lambda: f"run_{next(numbers):04}"


def cases(params):
    return tuple(f"case:{case['id']}" for case in params["cases"])


def node_types(trouble=()):
    """五种步骤的端口和 5.9 的登记一样，另加一种等人确认的。"""
    failing = list(trouble)

    async def policy(params, inputs, key):
        return {"citation": {"clause": "第 4.2 条", **inputs}}

    async def region(params, inputs, key):
        await asyncio.sleep(0.01)
        if failing:
            raise failing.pop(0)
        return {"citation": inputs["citation"], "decision": {"result": "c1", "text": "全国标准"}}

    async def amount(params, inputs, key):
        await asyncio.sleep(0.03)
        over = inputs["citation"]["amount"] > params["limit"]
        return {"decision": {"result": "c1" if over else "c2", "text": "核对过金额"}}

    async def branch(params, inputs, key):
        return {f"case:{inputs['value'][params['field']]}": inputs["value"]}

    async def draft(params, inputs, key):
        return {"review": {"result": "c1", "text": params["title"]}}

    citation = Port("citation")
    previous = Port("previous", many=True, required=False)
    material = Port("material", required=False)
    return {
        "policy": NodeType((), lambda p: ("citation",), policy),
        "region": NodeType((citation, previous), lambda p: ("citation", "decision"), region),
        "amount": NodeType((citation, previous), lambda p: ("decision",), amount),
        "branch": NodeType((Port("value"),), cases, branch, ("field",), exclusive=True),
        "draft": NodeType((Port("decision", many=True), material), lambda p: ("review",), draft),
        "approval": NodeType((Port("item"),), lambda p: ("approved", "rejected"), None, exclusive=True),
    }


GRAPH = json.loads((HERE / "flow.json").read_text())  # 5.10 的样例流程
WITH_APPROVAL = {
    "version": 2,
    "nodes": [
        *GRAPH["nodes"],
        {"id": "ask", "kind": "approval", "params": {}, "position": {"x": 1160, "y": 60}},
    ],
    "edges": [
        *GRAPH["edges"],
        {
            "id": "link-8",
            "source": "over",
            "sourceHandle": "review",
            "target": "ask",
            "targetHandle": "item",
        },
    ],
}


def changes(before: dict, after: dict) -> dict:
    """一个事件之后变了的字段。步骤只写变了的那几个，每个写全。"""
    found = {name: value for name, value in after.items() if value != before[name]}
    if "nodes" in found:
        old, new = before["nodes"], after["nodes"]
        found["nodes"] = {id_: node for id_, node in new.items() if node != old[id_]}
    return found


class Recorder:
    def __init__(self, title: str, graph: str, run: Run) -> None:
        self.title, self.graph, self.run = title, graph, run
        self.first = self.last = json.loads(model.dump_run(run))
        self.steps: list[dict] = []

    def __call__(self, event) -> None:
        now = json.loads(model.dump_run(self.run))
        event = json.loads(json.dumps(event))
        self.steps.append({"event": event, "changes": changes(self.last, now)})
        self.last = now

    def dump(self) -> dict:
        return {"title": self.title, "graph": self.graph, "run": self.first, "steps": self.steps}


async def main() -> None:
    types = node_types()
    flow = model.release("travel-check", 1, GRAPH, types)
    asking = model.release("travel-check", 1, WITH_APPROVAL, types)
    over, under = {"city": "上海", "amount": 820}, {"city": "成都", "amount": 400}
    recorded = []

    def start(title, graph, run):
        recorded.append(Recorder(title, graph, run))
        return recorded[-1]

    run = model.start_run(flow, over)
    await run_graph(run, flow, types, start("做完", "flow", run))

    run = model.start_run(flow, under)
    again = node_types([OSError("连接断开")])
    await run_graph(run, flow, again, start("自动再试一次", "flow", run))

    failed = model.start_run(flow, over)
    broken = node_types([NodeError("unknown_city", "地区表里没有这个城市")])
    await run_graph(failed, flow, broken, start("失败", "flow", failed))

    run = model.retry(failed, [])
    await run_graph(run, flow, types, start("重试", "flow", run))

    run = model.start_run(flow, over)
    task = asyncio.create_task(run_graph(run, flow, types, start("取消", "flow", run)))
    await asyncio.sleep(0.015)  # 地区核对完了，金额还在核对
    task.cancel()
    await asyncio.wait({task})

    for approved in (True, False):
        run = model.start_run(asking, over)
        emit = start("同意" if approved else "拒绝", "asking", run)
        await run_graph(run, asking, types, emit)
        model.decide(run, "ask", approved, emit)
        await run_graph(run, asking, types, emit)

    runs = [item.dump() for item in recorded]
    content = {"graphs": {"flow": GRAPH, "asking": WITH_APPROVAL}, "runs": runs}
    text = json.dumps(content, ensure_ascii=False, indent=2)
    (HERE / "runs.json").write_text(text + "\n")
    for item in recorded:
        print(item.title, len(item.steps), item.steps[-1]["event"]["type"])


asyncio.run(main())
