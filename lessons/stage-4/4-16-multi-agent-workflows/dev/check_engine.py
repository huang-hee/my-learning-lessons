"""自检：图模型的约定都成立。坏图不能运行，任何出错都有终态，写入不会做两遍。不属于判题。

在课程目录运行 uv run python dev/check_engine.py。
"""

import asyncio
import copy
import dataclasses
import itertools
import json
import logging
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

LESSON = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(LESSON / "solution"), str(LESSON)]
from engine import NotSaved, run_graph  # noqa: E402
from graph import (  # noqa: E402
    Event,
    NodeError,
    Run,
    Workflow,
    cancel,
    check_graph,
    decide,
    dump_run,
    load_run,
    recover,
    release,
    replay,
    retry,
    start_run,
)

from agents import research_agent, writer_agent  # noqa: E402
from nodes import BOARD, node_types  # noqa: E402

TYPES = dict(node_types(research_agent, writer_agent))
REPORT = json.loads((LESSON / "report.json").read_text(encoding="utf-8"))
SHARED = json.loads((LESSON / "shared.json").read_text(encoding="utf-8"))
WORKFLOW = release("travel-report", 3, REPORT, TYPES)


def expect(title: str, actual: object, expected: object) -> None:
    if actual != expected:
        raise SystemExit(f"{title}\n期望 {expected}\n实际 {actual}")


def refuse(title: str, action: Callable[[], object]) -> None:
    try:
        action()
    except ValueError:
        return
    raise SystemExit(f"{title}：应该报错，实际没有")


async def play(
    mode: str = "compare", types: dict[str, Any] = TYPES, **input_: Any
) -> tuple[Run, list[Event]]:
    events: list[Event] = []
    run = start_run(WORKFLOW, input_ or {"request": {"topic": "差旅报销", "mode": mode}})
    await run_graph(run, WORKFLOW, types, events.append)
    if run.status == "waiting_approval":
        decide(run, "review", True, events.append)
        await run_graph(run, WORKFLOW, types, events.append)
    expect("回放和运行一致", replay(REPORT, events), run)
    return run, events


def changed(edit: Callable[[Any], object]) -> list[str]:
    graph = copy.deepcopy(REPORT)
    edit(graph)
    return check_graph(graph, TYPES)


def check_definitions() -> None:
    route = next(i for i, node in enumerate(REPORT["nodes"]) if node["id"] == "route")
    bad: dict[str, Callable[[Any], object]] = {
        "没有 cases": lambda g: g["nodes"][route]["params"].pop("cases"),
        "没有 field": lambda g: g["nodes"][route]["params"].pop("field"),
        "分支编号重复": lambda g: g["nodes"][route]["params"]["cases"].append(
            {"id": "brief", "label": "又一个"}
        ),
        "field 是空的": lambda g: g["nodes"][route]["params"].update(field=" "),
        "field 是 null": lambda g: g["nodes"][route]["params"].update(field=None),
        "field 是数字": lambda g: g["nodes"][route]["params"].update(field=1),
        "cases 是字典": lambda g: g["nodes"][route]["params"].update(cases={"id": "brief"}),
        "cases 是空列表": lambda g: (
            g["nodes"][route]["params"].update(cases=[]),
            g.update(edges=[e for e in g["edges"] if e["source"] != "route"]),
            g["nodes"].pop(route + 1),  # 只接在分支后面的 faq，和它的线一起去掉
            g.update(edges=[e for e in g["edges"] if e["source"] != "faq"]),
        ),
        "分支没有 label": lambda g: g["nodes"][route]["params"]["cases"][0].pop("label"),
        "分支的 label 是数字": lambda g: g["nodes"][route]["params"]["cases"][0].update(label=1),
        "分支没有 id": lambda g: g["nodes"][route]["params"]["cases"][0].pop("id"),
        "分支的 id 是数字": lambda g: g["nodes"][route]["params"]["cases"][0].update(id=1),
        "分支的 id 是空白": lambda g: g["nodes"][route]["params"]["cases"][0].update(id=" "),
        "调研的 source 空着": lambda g: g["nodes"][1]["params"].update(source=""),
        "position 少了 y": lambda g: g["nodes"][0]["position"].pop("y"),
        "坐标是文字": lambda g: g["nodes"][0]["position"].update(x="0"),
        "坐标是 NaN": lambda g: g["nodes"][0]["position"].update(x=float("nan")),
        "坐标是 Infinity": lambda g: g["nodes"][0]["position"].update(x=float("inf")),
        "坐标大得画不出来": lambda g: g["nodes"][0]["position"].update(x=10**400),
        "坐标是 true": lambda g: g["nodes"][0]["position"].update(x=True),
        "节点编号是空白": lambda g: (
            g["nodes"][0].update(id=" "),
            [e.update(source=" ") for e in g["edges"] if e["source"] == "ask"],
        ),
        "连线编号是空的": lambda g: g["edges"][0].update(id=""),
        "没有 position": lambda g: g["nodes"][0].pop("position"),
        "position 是空的": lambda g: g["nodes"][0].update(position=None),
        "没有 kind": lambda g: g["nodes"][0].pop("kind"),
        "连线少一头": lambda g: g["edges"][0].pop("targetHandle"),
        "没有 edges": lambda g: g.pop("edges"),
        "旧版格式": lambda g: g.update(version=1),
        "连线重复": lambda g: g["edges"].append({**g["edges"][4], "id": "link-9"}),
        "连线编号重复": lambda g: g["edges"][1].update(id="link-1"),
        "起点不存在": lambda g: g["edges"][0].update(source="ghost"),
        "端口写错": lambda g: g["edges"][0].update(sourceHandle="oops"),
        "必接的端口没有接线": lambda g: g["edges"].pop(),
    }
    for title, edit in bad.items():
        if not changed(edit):
            raise SystemExit(f"check_graph 没有查出：{title}")

    expect(
        "shared.json 只差一个起点", check_graph(SHARED, TYPES), ["route：输入端口 value 没有接线"]
    )
    graph = copy.deepcopy(SHARED)
    graph["nodes"].append({**REPORT["nodes"][0]})
    wire = {"id": "link-2", "source": "ask", "sourceHandle": "request"}
    graph["edges"].append({**wire, "target": "route", "targetHandle": "value"})
    expect("shared.json 接上起点就能运行", check_graph(graph, TYPES), [])


async def check_runs() -> None:
    def handler(result: object) -> Any:
        async def run(params: Any, inputs: Any, key: str) -> Any:
            if isinstance(result, Exception):
                raise result
            return result

        return run

    for title, result in {
        "返回 None": None,
        "端口写错": {"oops": []},
        "写不成 JSON": {"evidence": {1, 2}},
        "代码出错": KeyError("写错的字段名"),
    }.items():
        broken = {**TYPES, "research": dataclasses.replace(TYPES["research"], run=handler(result))}
        run, _ = await play(types=broken)
        expect(title, (run.status, (run.error or {}).get("code")), ("failed", "internal_error"))

    calls: list[str] = []

    async def stuck(params: Any, inputs: Any, key: str) -> Any:
        calls.append(key)
        await asyncio.sleep(3600)

    slow = dataclasses.replace(TYPES["write"], run=stuck, seconds=0.05)
    run, _ = await play(types={**TYPES, "write": slow})
    expect("写作超时只做一次", ((run.error or {}).get("code"), len(calls)), ("unavailable", 1))
    run, _ = await play("deep")
    expect("没有命中分支", (run.error or {}).get("code"), "no_such_case")
    run, _ = await play(topic="差旅报销")
    expect("运行的输入少包一层", run.status, "failed")

    loose = Workflow("travel-report", 3, {**REPORT, "edges": REPORT["edges"][:-1]})
    run, events = start_run(loose, {}), list[Event]()
    try:
        await run_graph(run, loose, TYPES, events.append)
    except ValueError:
        expect("没检查过的图不运行", (run.status, events), ("queued", []))
    else:
        raise SystemExit("没检查过的图也运行了")

    def never(event: Event) -> None:
        raise OSError("数据库一直连不上")

    run = start_run(WORKFLOW, {})
    try:
        await run_graph(run, WORKFLOW, TYPES, never)
    except NotSaved:
        expect("一个事件都没存下来，运行不变", (run.status, run.last_seq), ("queued", 0))
    else:
        raise SystemExit("终态存不下来，应该告诉调用方")

    mine = copy.deepcopy(REPORT)
    workflow = release("travel-report", 4, mine, TYPES)
    mine["nodes"].clear()
    expect("发布之后改原来的图，不影响这一版", len(workflow.graph["nodes"]), 7)
    workflow.graph["nodes"][0]["params"]["note"] = "改过"
    try:
        await run_graph(start_run(workflow, {}), workflow, TYPES, never)
    except ValueError:
        pass
    else:
        raise SystemExit("发布之后改过的定义，不能运行")


class Table:
    """代替数据库：一个事务里存事件和运行。broken 里的那几次存不进去。"""

    def __init__(self, run: Run) -> None:
        self.run, self.events, self.saved = run, list[Event](), dump_run(run)
        self.calls, self.broken = 0, set[int]()

    def __call__(self, event: Event) -> None:
        self.calls += 1
        if self.calls in self.broken:
            raise OSError("数据库断开")
        self.events.append(copy.deepcopy(event))
        self.saved = dump_run(self.run)

    def check(self, title: str) -> None:
        if self.events:
            expect(f"{title}：库里的运行和事件", load_run(self.saved), replay(REPORT, self.events))
            expect(f"{title}：内存和库里", self.run, load_run(self.saved))


async def check_saving() -> None:
    """一次完整的运行里，任意两次存不进去，内存、库里的运行、事件三者始终一致。"""
    for broken in itertools.combinations(range(1, 20), 2):
        run = start_run(WORKFLOW, {"request": {"topic": "差旅报销", "mode": "compare"}})
        table = Table(run)
        table.broken = set(broken)
        for _ in range(4):  # 报错之后照课文说的办：决定原样再来，没收尾的 recover
            try:
                await run_graph(run, WORKFLOW, TYPES, table)
                if run.status == "waiting_approval":
                    decide(run, "review", True, table)
            except NotSaved:
                table.check(f"第 {broken} 次")
                try:
                    recover(run, WORKFLOW, TYPES, table)
                except OSError:
                    pass
            except OSError:
                pass
            table.check(f"第 {broken} 次")
        expect(f"第 {broken} 次存不进去，运行有结果", run.status in ("completed", "failed"), True)

    for action in ("取消", "重试之后取消"):
        for broken_at in range(1, 7):
            run = start_run(WORKFLOW, {"request": {"topic": "差旅报销", "mode": "compare"}})
            table = Table(run)
            await run_graph(run, WORKFLOW, TYPES, table)
            if action == "重试之后取消":
                cancel(run, table)
                run = retry(run, [])
                table = Table(run)
            table.broken = {table.calls + broken_at}
            for _ in range(2):
                try:
                    cancel(run, table)
                except OSError:
                    pass
            expect(action, run.status, "cancelled")
            table.check(action)


async def check_people() -> None:
    events: list[Event] = []
    run = start_run(WORKFLOW, {"request": {"topic": "差旅报销", "mode": "compare"}})
    await run_graph(run, WORKFLOW, TYPES, events.append)
    decide(run, "review", True, events.append)
    count = len(events)
    decide(run, "review", True, events.append)
    expect("同一个决定提交两次", len(events), count)
    refuse("换一个决定", lambda: decide(run, "review", False, events.append))
    cancel(run, events.append)
    cancel(run, events.append)
    expect("取消两次只有一个终态事件", [e["type"] for e in events[count:]], ["run.cancelled"])

    queued, events = start_run(WORKFLOW, {}), []
    cancel(queued, events.append)
    expect("排队时取消", [e["type"] for e in events], ["run.started", "run.cancelled"])
    expect("回放和运行一致", replay(REPORT, events), queued)


async def check_writes() -> None:
    sent = TYPES["publish"].run
    assert sent
    trouble: list[Exception] = [NodeError("board_closed", "公告板在维护"), ConnectionError("断线")]

    async def flaky(params: Any, inputs: Any, key: str) -> Any:
        if trouble and isinstance(trouble[0], NodeError):
            raise trouble.pop(0)
        result = await sent(params, inputs, key)
        if trouble:
            raise trouble.pop(0)  # 发出去了，回执丢了
        return result

    BOARD.clear()
    types = {**TYPES, "publish": dataclasses.replace(TYPES["publish"], run=flaky)}
    first, _ = await play(types=types)
    second = retry(first, [])
    refuse("那一次还没结束，不能再重试", lambda: retry(first, [second]))
    refuse("传进来的不是同一条链", lambda: retry(first, [start_run(WORKFLOW, {})]))
    await run_graph(second, WORKFLOW, types, lambda event: None)
    expect("回执丢了", (second.error or {}).get("code"), "uncertain_write")
    refuse("不知道做成了没有，不能重试", lambda: retry(second, [first]))
    refuse("从最早那次重试也不行", lambda: retry(first, [second]))
    wrong, right = {"publish": {"wrong": 1}}, {"publish": {"receipt": "查到了"}}
    known: dict[str, Any] = {"workflow": WORKFLOW, "types": types}
    refuse("填的输出，端口不对", lambda: retry(second, [first], wrong, **known))
    refuse("填了输出，没有定义可以核对", lambda: retry(second, [first], right))
    ghost = {**right, "ghost": {}}
    refuse("核对的不是图里的节点", lambda: retry(second, [first], ghost, **known))
    expect("端口对得上", retry(second, [first], right, **known).nodes["publish"].reused, True)
    third = retry(second, [first], {"publish": None})  # 就算核对错了，键不变也不会多发
    await run_graph(third, WORKFLOW, types, lambda event: None)
    expect("三次运行只有一条公告", (third.status, len(BOARD)), ("completed", 1))
    expect("最早那次运行", (third.root_id, third.retry_of), (first.id, second.id))
    refuse("做完了，不能再重试", lambda: retry(second, [first, third], {"publish": None}))


async def main() -> None:
    logging.disable(logging.CRITICAL)
    check_definitions()
    await check_runs()
    await check_people()
    await check_writes()
    await check_saving()
    print("图模型的约定都符合。")


if __name__ == "__main__":
    asyncio.run(main())
