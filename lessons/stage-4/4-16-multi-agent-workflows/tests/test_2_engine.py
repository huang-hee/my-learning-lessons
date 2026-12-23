"""图执行器的行为判题。每个用例自己拼一张小图。"""

import asyncio
import copy
import importlib
import logging
import math
from collections.abc import Callable
from types import ModuleType
from typing import Any

import pytest
from helpers import WAIT, cancel_and_collect, error_of
from lesson_kit import assert_equal, assert_raises_async, await_within, explain

type Values = dict[str, Any]

FINAL = ("run.completed", "run.failed", "run.cancelled")


class Board:
    """一张小图，和它的执行记录。节点按 nodes 的次序写进定义，故意不按先后排。"""

    def __init__(self, graph: ModuleType, nodes: str, *links: str) -> None:
        async def pass_on(params: Values, inputs: Values, key: str) -> Values:
            return inputs

        self.graph = graph
        ask = (graph.Port("item"),)
        self.types: dict[str, Any] = {
            "request": graph.NodeType((), lambda params: ("out",), pass_on),
            "approval": graph.NodeType(ask, lambda params: ("approved", "rejected"), None),
        }
        self.calls: list[str] = []
        self.inputs: dict[str, Values] = {}
        self.events: list[Any] = []
        definition: dict[str, Any] = {"version": 2, "nodes": [], "edges": []}
        for name in nodes.split():
            id_, _, kind = name.partition(":")
            place = {"position": {"x": 0, "y": 0}, "params": {}}
            definition["nodes"].append({"id": id_, "kind": kind or id_, **place})
        for number, link in enumerate(links, 1):  # 形如 a.out > b.in
            (source, output), (target, input_) = (end.split(".") for end in link.split(" > "))
            ends = {"source": source, "sourceHandle": output}
            ends |= {"target": target, "targetHandle": input_}
            definition["edges"].append({"id": f"link-{number}", **ends})
        self.workflow = graph.Workflow("judge", 1, definition)

    def step(
        self, name: str, ports: str, run: Any, out: str = "out", many: str = "", **options: Any
    ) -> None:
        async def handler(params: Values, inputs: Values, key: str) -> Values:
            self.calls.append(name)
            self.inputs[name] = inputs
            result = run(inputs)
            values: Values = await result if asyncio.iscoroutine(result) else result
            return values

        inputs = tuple(self.graph.Port(port, many=port == many) for port in ports.split())
        outputs = tuple(out.split())
        self.types[name] = self.graph.NodeType(inputs, lambda params: outputs, handler, **options)

    def start(self) -> Any:
        self.events.clear()
        return self.graph.start_run(self.workflow, {"out": "开始"})

    def save(self, event: Any) -> None:
        self.events.append(copy.deepcopy(event))

    async def play(
        self,
        engine: ModuleType,
        run: Any,
        note: str | None = None,
        emit: Callable[[Any], None] | None = None,
    ) -> Any:
        """跑到停下。执行器自己抛出的异常会被 run_graph 记进日志，这里把它报出来。"""
        crashes: list[BaseException] = []

        class Watch(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                if record.exc_info and record.exc_info[1]:
                    crashes.append(record.exc_info[1])

        watch, logger = Watch(), logging.getLogger("engine")
        logger.addHandler(watch)
        try:
            going = engine.run_graph(run, self.workflow, self.types, emit or self.save)
            await await_within(going, seconds=WAIT, note=note)
        finally:
            logger.removeHandler(watch)
        if crashes and emit is None:
            crash = crashes[0]
            while isinstance(crash, BaseExceptionGroup):
                crash = crash.exceptions[0]
            pytest.fail(explain("执行图的时候代码报错", expected="没有报错", actual=crash))
        return run

    def seen(self, type_: str) -> list[str]:
        return [e["data"].get("node_id", "") for e in self.events if e["type"] == type_]

    def check_events(self, title: str, run: Any) -> None:
        """只凭事件能重建出同一个运行，终态的事件恰好一个，并且在最后。"""
        kinds = [event["type"] for event in self.events]
        ended = [kind for kind in kinds if kind in FINAL]
        expected = [f"run.{run.status}"]
        assert_equal(f"{title}：终态的事件恰好一个", expected=expected, actual=ended)
        assert_equal(f"{title}：它是最后一个事件", expected=expected[0], actual=kinds[-1])
        ours, again = fields_of(run), fields_of(self.graph.replay(self.workflow.graph, self.events))
        wrong = [name for name in ours if ours[name] != again[name]]
        assert_equal(
            f"{title}：只按事件重建出来的运行，和引擎的一样",
            expected={name: ours[name] for name in wrong},
            actual={name: again[name] for name in wrong},
        )


def fields_of(run: Any) -> Values:
    """把一次运行摊平成「字段 → 值」，方便指出哪里不一样。"""
    fields = {key: value for key, value in vars(run).items() if key != "nodes"}
    for node_id, state in run.nodes.items():
        fields |= {f"{node_id}.{key}": value for key, value in vars(state).items()}
    return fields


def statuses(run: Any) -> dict[str, str]:
    return {node_id: state.status for node_id, state in run.nodes.items()}


def test_order(engine: ModuleType, graph: ModuleType) -> None:
    """节点按连线的先后执行，没有走到的分支跳过，汇合的节点收到走到的那一路。"""

    async def check() -> None:
        board = Board(
            graph,
            "after join long2 long1 short choose begin:request",
            "begin.out > choose.in",
            "choose.yes > short.in",
            "choose.no > long1.in",
            "long1.out > long2.in",
            "long2.out > join.all",
            "short.out > join.all",
            "long2.out > after.in",
        )
        taken = "yes"
        board.step("choose", "in", lambda inputs: {taken: "走这边"}, out="yes no", exclusive=True)
        for name in ("short", "long1", "long2", "after"):
            board.step(name, "in", lambda inputs, name=name: {"out": f"{name} 做完"})
        board.step("join", "all", lambda inputs: {"out": "汇合"}, many="all")

        run = await board.play(engine, board.start())
        assert_equal("按连线的先后执行", expected=["choose", "short", "join"], actual=board.calls)
        assert_equal(
            "起点收到运行的输入，往下传", expected={"in": "开始"}, actual=board.inputs["choose"]
        )
        expected = {
            **{"after": "skipped", "join": "completed", "long2": "skipped", "long1": "skipped"},
            **{"short": "completed", "choose": "completed", "begin": "completed"},
        }
        assert_equal("选了 yes，no 后面整条都跳过", expected=expected, actual=statuses(run))
        assert_equal(
            "join 收到的", expected={"all": ["short 做完"]}, actual=board.inputs.get("join")
        )
        skipped = sorted(board.seen("node.skipped"))
        assert_equal(
            "每个跳过的节点发一次事件", expected=["after", "long1", "long2"], actual=skipped
        )
        assert_equal("有跳过的节点也算完成", expected="completed", actual=run.status)
        assert_equal(
            "输出取自没有下游的节点", expected={"join": {"out": "汇合"}}, actual=run.output
        )
        board.check_events("选了 yes", run)

        taken = "no"
        run = await board.play(engine, board.start())
        assert_equal("选了 no，跳过的是另一边", expected="skipped", actual=statuses(run)["short"])

    asyncio.run(check())


def test_parallel(engine: ModuleType, graph: ModuleType) -> None:
    """互不依赖的节点同时执行，每个端口按连线的次序收到数据，和谁先做完无关。"""

    async def check() -> None:
        board = Board(
            graph,
            "join right left begin:request",
            "begin.out > left.in",
            "begin.out > right.in",
            "left.text > join.all",
            "right.text > join.all",
            "left.count > join.count",
        )
        started = {"left": asyncio.Event(), "right": asyncio.Event()}

        async def branch(name: str, other: str, delay: float) -> Values:
            started[name].set()
            await started[other].wait()
            await asyncio.sleep(delay)
            return {"text": f"{name} 的文字", "count": f"{name} 的数量"}

        both = "text count"
        board.step("left", "in", lambda inputs: branch("left", "right", 0.03), out=both)
        board.step("right", "in", lambda inputs: branch("right", "left", 0), out=both)
        board.step("join", "all count", lambda inputs: {"out": "汇合"}, many="all")
        run = await board.play(engine, board.start(), "left 和 right 都开始之后才会各自返回")

        expected = {"all": ["left 的文字", "right 的文字"], "count": "left 的数量"}
        assert_equal(
            "join 等两边都完成。all 能接多条线，按线的次序收到列表",
            expected=expected,
            actual=board.inputs.get("join"),
        )
        assert_equal(
            "每个节点只执行一次", expected=["join", "left", "right"], actual=sorted(board.calls)
        )
        assert_equal("都做完了", expected="completed", actual=run.status)
        board.check_events("都做完了", run)

        # quick1 和 quick2 紧挨着做完，两次都会看到 next 能开始了
        links = ("begin.out > quick1.in", "begin.out > quick2.in", "quick1.out > next.in")
        board = Board(graph, "next quick2 quick1 begin:request", *links)
        for name in ("quick1", "quick2", "next"):
            board.step(name, "in", lambda inputs: {"out": "做完"})
        run = await board.play(engine, board.start())
        assert_equal("next 只执行一次", expected=1, actual=board.calls.count("next"))
        board.check_events("两个节点紧挨着做完", run)

    asyncio.run(check())


def test_approval(engine: ModuleType, graph: ModuleType) -> None:
    """要人确认的节点等别的都做完才问，停下之后换一个进程也能接着跑，或者取消。"""

    async def check(answer: str) -> None:
        board = Board(
            graph,
            "send ask:approval more other draft begin:request",
            "begin.out > draft.in",
            "draft.out > ask.item",
            "ask.approved > send.in",
            "other.out > more.in",
        )

        async def slow() -> Values:
            await asyncio.sleep(0.02)
            return {"out": "不相干的活"}

        board.step("draft", "in", lambda inputs: {"out": "稿件"})
        board.step("send", "in", lambda inputs: {"out": "已发送"}, effect="write")
        board.step("other", "", lambda inputs: slow())
        board.step("more", "in", lambda inputs: {"out": "跟着 other 做完"})

        run = await board.play(engine, board.start())
        assert_equal("停下来等人", expected="waiting_approval", actual=run.status)
        expected = {"ask": "waiting_approval", "send": "pending", "more": "completed"}
        actual = {name: statuses(run)[name] for name in expected}
        assert_equal("确认之前不发送，不相干的照做", expected=expected, actual=actual)
        done = ["draft", "more", "other"]
        assert_equal(
            "只请求一次确认", expected=["ask"], actual=board.seen("node.approval_required")
        )
        last = board.events[-1]["type"]
        assert_equal("别的节点都做完之后才请求确认", expected="node.approval_required", actual=last)
        run = await board.play(engine, run)
        assert_equal("还没有决定，再调用也不动", expected=done, actual=sorted(board.calls))

        run = graph.load_run(graph.dump_run(run))
        if answer == "取消":
            graph.cancel(run, board.save)
        else:
            graph.decide(run, "ask", answer == "同意", board.save)
        run = await board.play(engine, run)
        if answer == "同意":
            done.append("send")
            assert_equal(
                "发送的是确认过的那份", expected={"in": "稿件"}, actual=board.inputs.get("send")
            )
        assert_equal(f"{answer}之后执行过的节点", expected=done, actual=sorted(board.calls))
        expected_status = "cancelled" if answer == "取消" else "completed"
        assert_equal(f"{answer}之后，运行结束", expected=expected_status, actual=run.status)
        board.check_events(answer, run)

    for answer in ("同意", "拒绝", "取消"):
        asyncio.run(check(answer))


def test_stop(engine: ModuleType, graph: ModuleType) -> None:
    """失败或取消都只有一个终态，写入不重试，只有最后一次运行能重试，只补没做完的。"""

    async def check(stop: str) -> None:
        board = Board(
            graph,
            "last middle tail side first begin:request",
            "begin.out > first.in",
            "first.out > middle.in",
            "first.out > side.in",
            "middle.out > last.all",
            "side.out > last.all",
            "side.out > tail.in",
        )
        side_started, middle_started = asyncio.Event(), asyncio.Event()
        trouble, cleaned = [stop], list[str]()

        async def middle() -> Values:
            middle_started.set()
            await side_started.wait()
            problem = trouble.pop() if trouble else None  # 只有第一次会出事
            if problem == "失败":
                raise graph.NodeError("bad_input", "这份资料读不懂")
            if problem == "取消":
                try:
                    await asyncio.sleep(3600)
                finally:
                    cleaned.append("middle")
            return {"out": "middle"}

        async def side() -> Values:
            side_started.set()
            await middle_started.wait()
            await asyncio.sleep(0.02 if stop == "失败" else 0)
            return {"out": "side"}

        board.step("first", "in", lambda inputs: {"out": "first"})
        board.step("middle", "in", lambda inputs: middle())
        board.step("side", "in", lambda inputs: side())
        board.step("tail", "in", lambda inputs: {"out": "tail"})
        board.step("last", "all", lambda inputs: {"out": inputs["all"]}, many="all")

        run = board.start()
        if stop == "失败":
            await board.play(engine, run)
            assert_equal("有节点失败，运行就是失败", expected="failed", actual=run.status)
            code = run.nodes["middle"].error and run.nodes["middle"].error["code"]
            assert_equal("失败的原因记在节点上", expected="bad_input", actual=code)
            # middle 失败的时候 side 还没做完，它的下游不该再开始
            expected = ["first", "middle", "side"]
            assert_equal("失败之后不再开始新的节点", expected=expected, actual=sorted(board.calls))
        else:
            task = asyncio.create_task(
                engine.run_graph(run, board.workflow, board.types, board.save)
            )
            try:
                note = "等 middle 和 side 都开始"
                await await_within(middle_started.wait(), seconds=WAIT, note=note)
                await await_within(side_started.wait(), seconds=WAIT, note=note)
                await asyncio.sleep(0.05)
                task.cancel()
                note = "运行被取消，调用方应收到取消"
                await assert_raises_async(asyncio.CancelledError, task, note=note, seconds=WAIT)
            finally:
                await cancel_and_collect(task)
            assert_equal("收到取消时，正在执行的节点已经停下", expected=["middle"], actual=cleaned)
            assert_equal("运行记为取消", expected="cancelled", actual=run.status)
        side_status = run.nodes["side"].status
        assert_equal(f"{stop}时 side 的结果留着", expected="completed", actual=side_status)
        board.check_events(stop, run)

        board.calls.clear()
        board.events.clear()
        again = await board.play(engine, graph.retry(run, []))
        # 取消的时候，side 的下游可能已经做完，也可能还没轮到
        left = sorted(name for name, state in run.nodes.items() if state.status != "completed")
        assert_equal("重试时只补没做完的", expected=left, actual=sorted(board.calls))
        expected_last = {"all": ["middle", "side"]}
        assert_equal("沿用 side 的结果", expected=expected_last, actual=board.inputs.get("last"))
        assert_equal("重试后完成", expected="completed", actual=again.status)
        board.check_events("重试", again)

    for stop in ("失败", "取消"):
        asyncio.run(check(stop))

    async def broken(effect: str) -> None:
        board = Board(graph, "work begin:request", "begin.out > work.in")

        def cut_off(inputs: Values) -> Values:
            if len(board.calls) == 1:
                raise ConnectionResetError("断线")
            return {"out": "做完"}

        board.step("work", "in", cut_off, effect=effect)
        run = await board.play(engine, board.start())
        title = "写入的节点断线，不知道做成了没有" if effect == "write" else "只读的节点断线一次"
        expected = (1, "failed") if effect == "write" else (2, "completed")
        actual = (len(board.calls), run.status)
        assert_equal(f"{title}：执行几次，运行的状态", expected=expected, actual=actual)
        board.check_events(title, run)

    for effect in ("read", "write"):
        asyncio.run(broken(effect))

    async def chain() -> None:
        links = ("begin.out > draft.in", "draft.out > send.in")
        board = Board(graph, "send draft begin:request", *links)
        sent: list[str] = []

        def draft(inputs: Values) -> Values:
            if board.calls.count("draft") <= 2:
                raise graph.NodeError("draft_rejected", "没有写好")
            return {"out": "稿件"}

        def send(inputs: Values) -> Values:
            sent.append(inputs["in"])  # 对方收到了，也不认幂等键
            if len(sent) == 1:
                raise ConnectionResetError("回执丢了")
            return {"out": "回执"}

        board.step("draft", "in", draft)
        board.step("send", "in", send, effect="write")
        runs = [await board.play(engine, board.start())]
        for _ in range(2):  # 第二次还是没写好，第三次发出去了，但不知道结果
            again = graph.retry(runs[-1], runs[:-1])
            board.events.clear()
            runs.append(await board.play(engine, again))
        first, second, third = runs
        assert_equal("前两次没写好，第三次发了一回", expected=["稿件"], actual=sent)

        known = {"workflow": board.workflow, "types": board.types}

        def refuse(title: str, run: Any, others: list[Any], checked: Any = None) -> None:
            with pytest.raises(ValueError):
                graph.retry(run, others, checked, **known)
                pytest.fail(explain(title, expected="ValueError", actual="放行了"))

        refuse("第一次运行已经重试过，不能再从它重试", first, [second, third])
        refuse("只传来直接的那次重试，也不能放行", first, [second])
        refuse("第二次运行已经重试过，不能再从它重试", second, [first, third])
        refuse("最后一次不知道发出去没有，要先人工核对", third, [first, second])
        checked = {"send": {"out": "查到了"}}
        wrong = {"send": {"receipt": "查到了"}}
        title = "人工填的输出，端口和登记的 out 不一样，不能放行"
        refuse(title, third, [first, second], wrong)
        fourth = graph.retry(third, [first, second], checked, **known)
        refuse("链上有一次还没有结束", third, [first, second, fourth])
        board.events.clear()
        await board.play(engine, fourth)
        actual = (fourth.status, len(sent))
        assert_equal("核对过是发出去了，不再发", expected=("completed", 1), actual=actual)
        refuse("链上有一次已经做完", third, [first, second, fourth])

    asyncio.run(chain())

    async def unsaved() -> None:
        board = Board(graph, "work begin:request", "begin.out > work.in")
        board.step("work", "in", lambda inputs: {"out": "做完"})
        trouble = [OSError("数据库断开")]

        def save(event: Any) -> None:
            if event["type"] == "node.completed" and trouble:
                raise trouble.pop()
            board.save(event)

        run = await board.play(engine, board.start(), emit=save)
        assert_equal("事件存不下来，运行不能停在 running", expected="failed", actual=run.status)
        board.check_events("存事件时出错", run)

    asyncio.run(unsaved())

    async def refused() -> None:
        board = Board(graph, "begin:request")
        run = board.start()
        board.workflow = graph.Workflow("judge", 2, board.workflow.graph)
        note = "运行绑定第 1 版，不能拿第 2 版来跑"
        await error_of(board.play(engine, run), ValueError, note=note)
        board = Board(graph, "work begin:request")
        board.step("work", "in", lambda inputs: {"out": "做完"})
        note = "work 的输入端口没有接线，这张图不能运行"
        await error_of(board.play(engine, board.start()), ValueError, note=note)

    asyncio.run(refused())

    async def bad_graph(title: str, edit: Callable[[Any], object] | None) -> None:
        board = Board(graph, "begin:request pick:branch", "begin.out > pick.value")
        board.types["branch"] = importlib.import_module("nodes").BRANCH  # 课程登记的分支节点
        definition = copy.deepcopy(board.workflow.graph)
        cases = [{"id": "brief", "label": "速览"}, {"id": "compare", "label": "对照"}]
        definition["nodes"][1]["params"] = {"field": "mode", "cases": cases}
        if edit:
            edit(definition)
        board.workflow = graph.Workflow("judge", 1, definition)
        run = graph.start_run(board.workflow, {"out": {"mode": "brief"}})
        if edit is None:
            await board.play(engine, run, title)
            assert_equal(title, expected="completed", actual=run.status)
            return
        await error_of(board.play(engine, run), ValueError, note=f"{title}，这张图不能运行")
        assert_equal(f"{title}，不能运行的图没有事件", expected=[], actual=board.events)

    def pick(g: Any) -> Any:
        return g["nodes"][1]["params"]

    asyncio.run(bad_graph("画完整的图能运行", None))
    edits: dict[str, Callable[[Any], object]] = {
        "分支的 field 空着": lambda g: pick(g).update(field=""),
        "分支的 field 是数字": lambda g: pick(g).update(field=1),
        "一个分支都没有": lambda g: pick(g).update(cases=[]),
        "有个分支没有 label": lambda g: pick(g)["cases"][1].pop("label"),
        "有个分支的 id 是空白": lambda g: pick(g)["cases"][1].update(id=" "),
        "有个分支的 id 是数字": lambda g: pick(g)["cases"][1].update(id=2),
        "节点的坐标是文字": lambda g: g["nodes"][0]["position"].update(x="0"),
        "节点的坐标是 NaN": lambda g: g["nodes"][0]["position"].update(y=math.nan),
        "多出一个节点，编号是空白": lambda g: g["nodes"].append({**g["nodes"][0], "id": " "}),
    }
    for title, edit in edits.items():
        asyncio.run(bad_graph(title, edit))
