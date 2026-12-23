from __future__ import annotations

import asyncio
import json
import logging
import secrets
from collections.abc import Callable, Coroutine
from decimal import Decimal
from functools import partial
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest
from fakes import RecordingDesk, ScriptedModel, Tree, call, request_tools, text
from lesson_kit import assert_equal, assert_raises, call_within, run_python, target_dir

type Play = Callable[[Coroutine[Any, Any, Any]], Any]

RICH = 100_000_000
SECRET = "身份证 110101"


def only_task(exported: list[list[Any]]) -> list[Any]:
    assert_equal("停下时，export 被调用的次数", expected=1, actual=len(exported))
    return exported[0]


def new_job(run_id: str = "run-1") -> Any:
    """trace 只用到任务的这两个字段。"""
    return SimpleNamespace(id=run_id, last_seq=0)


# ---- 第 1 步 ----


def test_nesting(tracing: ModuleType, play: Play) -> None:
    """步骤按 with 的嵌套记下上级，同时进行的不会挂错；再开始一段，编号接着数"""
    exported: list[list[Any]] = []
    job = new_job()

    async def branch(name: str, first: float, second: float) -> None:
        with tracing.span("tool", name):
            await asyncio.sleep(first)
            with tracing.span("execution", name):
                await asyncio.sleep(second)

    async def scene() -> None:
        with tracing.trace(job, "agent", exported.append):
            with tracing.span("model", "chat"):
                pass
            async with asyncio.TaskGroup() as group:
                group.create_task(branch("get_weather", 3, 1))
                group.create_task(branch("calculator", 1, 4))
            with tracing.span("model", "chat"):
                pass

    play(scene())
    spans = only_task(exported)
    names = {step.span_id: step.name for step in spans}
    actual = sorted((step.kind, step.name, names.get(step.parent_id)) for step in spans)
    assert_equal(
        "两个工具同时执行，进出的时刻互相错开。每个步骤的（种类、名字、上级的名字）",
        expected=[
            ("execution", "calculator", "calculator"),
            ("execution", "get_weather", "get_weather"),
            ("model", "chat", "agent"),
            ("model", "chat", "agent"),
            ("run", "agent", None),
            ("tool", "calculator", "agent"),
            ("tool", "get_weather", "agent"),
        ],
        actual=actual,
    )
    assert_equal(
        "这些步骤的 run_id，不重复的 trace_id 和 span_id 各有几个",
        expected=({"run-1"}, 1, 7),
        actual=(
            {step.run_id for step in spans},
            len({step.trace_id for step in spans}),
            len(names),
        ),
    )

    second: list[list[Any]] = []
    sent = "5b8aa5a2d2c872e8321cf37308d69df2"
    with tracing.trace(job, "agent", second.append, traceparent=f"00-{sent}-051581bf3cb55c13-01"):
        with tracing.span("model", "chat"):
            pass
    assert_equal(
        "同一个任务再开始一段，请求头 traceparent 带来了追踪编号。这一段的（trace_id、seq）",
        expected=[(sent, 8), (sent, 9)],
        actual=sorted((step.trace_id, step.seq) for step in only_task(second)),
    )


def test_clock(tracing: ModuleType) -> None:
    """时刻从这一段开始时算起，经过的时间只看单调时钟"""
    exported: list[list[Any]] = []
    ticks, date = [50.0], [1000.0]
    options = {"clock": lambda: ticks[0], "wall": lambda: date[0]}
    with tracing.trace(new_job(), "agent", exported.append, **options):
        ticks[0] += 1.5
        with tracing.span("tool", "get_weather"):
            ticks[0] += 0.25
            date[0] -= 600  # 系统时间被往回校准了十分钟
        with tracing.span("tool", "calculator"):
            ticks[0] += 0.5
    spans = only_task(exported)
    assert_equal(
        "日期时间从 1000 秒开始，中途被往回校准。各步骤的（开始、耗时），单位毫秒",
        expected={
            "agent": (1_000_000, 2250),
            "get_weather": (1_001_500, 250),
            "calculator": (1_001_750, 500),
        },
        actual={s.name: (round(s.started_at_ms, 3), round(s.duration_ms, 3)) for s in spans},
    )


def test_errors(tracing: ModuleType, chat: ModuleType) -> None:
    """出错和取消都记下来，异常照样往外传；追踪写不出去不影响任务"""
    cases: list[tuple[BaseException, str, str | None]] = [
        (chat.ModelError("llm_rate_limited", SECRET, status=429), "error", "llm_rate_limited"),
        (ValueError(SECRET), "error", "ValueError"),
        (asyncio.CancelledError(), "cancelled", None),
    ]
    for error, status, code in cases:
        exported: list[list[Any]] = []

        def scene(error: BaseException = error, exported: list[Any] = exported) -> None:
            with tracing.trace(new_job(), "agent", exported.append):
                with tracing.span("request", "chat"):
                    raise error

        name = type(error).__name__
        assert_raises(type(error), scene, note=f"步骤里抛出 {name}，要原样传出去")
        assert_equal(
            f"抛出 {name}：各步骤的（状态、错误码），只记错误码，不记报错原文",
            expected=[("request", status, code), ("run", status, code)],
            actual=sorted((s.kind, s.status, s.error) for s in only_task(exported)),
        )

    received: list[list[Any]] = []

    def broken(spans: list[Any]) -> None:
        received.append(spans)
        raise OSError("磁盘满了")

    done: list[str] = []
    with tracing.trace(new_job(), "agent", broken):
        with tracing.span("tool", "get_weather"):
            done.append("get_weather")
    with tracing.span("tool", "calculator"):
        done.append("照常运行")
    assert_equal(
        "export 抛出 OSError，后面又有一个不在追踪里的步骤：做完的事，追踪里的步骤数",
        expected=(["get_weather", "照常运行"], [2]),
        actual=(done, [len(spans) for spans in received]),
    )


# ---- 第 2 步 ----


def traced(play: Play, agent: ModuleType, run: Any, *args: Any, **about: Any) -> Tree:
    exported: list[list[Any]] = []
    play(agent.run_traced(run, *args, exported.append, **about))
    return Tree(only_task(exported))


def test_steps(
    agent: ModuleType,
    chat: ModuleType,
    state: ModuleType,
    desk: ModuleType,
    store: ModuleType,
    play: Play,
) -> None:
    """每次请求、每次执行各是一个步骤，和账本一行对一行；没做成的标成出错；接着跑仍是同一次任务"""
    model = ScriptedModel(
        chat.ModelError("llm_error", status=503),
        request_tools(call("call_1", "get_weather"), call("call_2", "calculator")),
        text("好了"),
        usage=chat.Usage(900, 40, 600, 200),
    )
    helper = RecordingDesk(
        desk, get_weather=["lost", 3], calculator=[1, {"error": {"code": "invalid_arguments"}}]
    )
    run = state.start_run("你好")
    limits = state.Limits(micro_yuan=RICH)
    tree = traced(play, agent, run, model, helper, limits, prompt_version="v7")
    ok_request: tuple[Any, ...] = ("request", "ok", None, [])
    lost: tuple[Any, ...] = ("execution", "error", "ToolInterrupted", [])
    expected = [
        ("model", "ok", None, [("request", "error", "llm_error", []), ok_request]),
        ("tool", "ok", None, [lost, ("execution", "ok", None, [])]),
        (
            *("tool", "error", "invalid_arguments"),
            [("execution", "error", "invalid_arguments", [])],
        ),
        ("model", "ok", None, [ok_request]),
    ]
    actual = tree.outline()
    assert_equal(
        "第一次请求 503；get_weather 断了一次再成功，calculator 说参数不对。根步骤下面的步骤，"
        "每个写成（种类、状态、错误码、下级）",
        expected=sorted(expected, key=repr),
        actual=sorted(actual[0][3], key=repr) if actual else [],
    )
    tools = [step for step in tree.spans if step.kind == "tool"]
    assert_equal(
        "工具步骤的名字和 call_id，根步骤的 prompt_version",
        expected=([("calculator", "call_2"), ("get_weather", "call_1")], "v7"),
        actual=(
            sorted((step.name, step.attributes.get("call_id")) for step in tools),
            tree.children(None)[0].attributes.get("prompt_version"),
        ),
    )
    keys = ("input_tokens", "cached_tokens", "cache_write_tokens", "output_tokens")
    requests = sorted((s for s in tree.spans if s.kind == "request"), key=lambda s: s.seq)
    used = (900, 600, 200, 40)
    assert_equal(
        "三次请求的用量：输入、读缓存、写缓存、输出。第一次没有上报，不能写成 0",
        expected=[(None,) * 4, used, used],
        actual=[tuple(step.attributes.get(key) for key in keys) for step in requests],
    )

    attempts = {
        name: [
            step.attributes.get("attempt")
            for step in sorted(tree.spans, key=lambda s: s.seq)
            if step.kind in ("request", "execution") and step.name == name
        ]
        for name in ("chat", "get_weather", "calculator")
    }
    assert_equal(
        "每次请求、每次执行的 attempt，是这次询问或调用里的第几次",
        expected={"chat": [1, 2, 1], "get_weather": [1, 2], "calculator": [1]},
        actual=attempts,
    )

    def failing() -> ScriptedModel:
        return ScriptedModel(*(chat.ModelError("llm_error", status=500) for _ in range(5)))

    def asking(name: str) -> ScriptedModel:
        return ScriptedModel(request_tools(call("call_1", name)), text("好了"))

    message = {"role": "assistant", "content": None, "refusal": "不行"}
    refusal = ScriptedModel({"message": message, "finish_reason": "stop"})
    # 每一行：情形、模型、工具的回应、限制，根步骤的结果，第一个 model 或 tool 步骤的错误码，次数
    scenes: list[tuple[Any, ...]] = [
        ("回答完", ScriptedModel(text("好了")), {}, {}, ("completed", None), "model", None, 1),
        ("拒答", refusal, {}, {}, ("refused", None), "model", None, 1),
        (
            *("重试用完", failing(), {}, {"retries": 1}),
            *(("failed", "llm_error"), "model", "llm_error", 2),
        ),
        (
            *("步数用完", failing(), {}, {"steps": 2, "retries": 5}),
            *(("step_limit", "step_limit"), "model", "step_limit", 2),
        ),
        (
            *("一分钱没有", ScriptedModel(), {}, {"micro_yuan": 0}),
            *(("budget", "budget"), "model", "budget", 0),
        ),
        (
            *("到点了", ScriptedModel(99.0), {}, {"seconds": 1}),
            *(("timeout", "timeout"), "model", None, 1),
        ),
        (
            *("只读工具三次都没有回应", asking("get_weather"), {"get_weather": ["lost"] * 3}, {}),
            *(("completed", None), "tool", "tool_unavailable", 3),
        ),
        (
            *("发邮件没有收到回应", asking("send_email"), {"send_email": ["lost"]}, {}),
            *(("uncertain_write", None), "tool", "uncertain_write", 1),
        ),
    ]
    for title, script, outcomes, settings, root_result, kind, code, count in scenes:
        limits = state.Limits(**{"micro_yuan": RICH, **settings})
        helper = RecordingDesk(desk, **outcomes)
        tree = traced(play, agent, state.start_run("你好"), script, helper, limits)
        root = tree.children(None)[0]
        step = next((s for s in tree.children(root) if s.kind == kind), None)
        inner = tree.children(step) if step else []
        assert_equal(
            f"{title}：根步骤的 run_status 和错误码，{kind} 步骤的错误码，它下面有几个步骤",
            expected=(root_result, code, count),
            actual=(
                (root.attributes.get("run_status"), root.error),
                step.error if step else "没有这个步骤",
                len(inner),
            ),
        )

    run = state.start_run("发公告")
    script = asking("publish_notice")
    exported: list[Any] = []
    limits = state.Limits(micro_yuan=RICH)
    sent = ["5b8aa5a2d2c872e8321cf37308d69df2", "9c3f1e7a40d64b7fa1c2d3e4f5061728"]
    for trace_id in sent:
        header = f"00-{trace_id}-051581bf3cb55c13-01"
        helper = RecordingDesk(desk)
        play(agent.run_traced(run, script, helper, limits, exported.extend, traceparent=header))
        if run.status == "waiting_approval":
            state.decide(run, "call_1", True, by="user-7", changed=["text"])
    tasks = store.group_tasks(exported)
    segments = tasks[0].segments if tasks else []
    assert_equal(
        "两个请求各带一个 traceparent，两段的 trace_id",
        expected=sent,
        actual=[step.trace_id for step in segments],
    )
    top = sorted(Tree(list(tasks[0].spans)).children(None), key=lambda s: s.seq) if tasks else []
    assert_equal(
        "停下来等确认，同意之后接着跑：分成几次任务，结果，最上面一层有哪些步骤，确认的记录",
        expected=(
            *(1, "completed", ["run", "approval", "run"]),
            {
                "call_id": "call_1",
                "decision": "approved",
                "decided_by": "user-7",
                "changed": "text",
            },
        ),
        actual=(
            *(len(tasks), tasks[0].status if tasks else None, [step.kind for step in top]),
            next((step.attributes for step in top if step.kind == "approval"), None),
        ),
    )


def test_content(
    tracing: ModuleType,
    agent: ModuleType,
    chat: ModuleType,
    state: ModuleType,
    desk: ModuleType,
    store: ModuleType,
    play: Play,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """提示词、问题、回答、工具的参数和结果都不进追踪和日志，步骤名和错误码只收登记过的"""
    caplog.set_level(logging.DEBUG)
    leaky = {"error": {"code": SECRET, "message": SECRET}}
    model = ScriptedModel(
        request_tools(call("call_1", "get_weather", city=SECRET), call(SECRET, f"查{SECRET}")),
        chat.ModelError("llm_error", SECRET, status=503),
        chat.ModelError(SECRET, SECRET, status=503),
        text(f"你的{SECRET}", reason=SECRET),
        usage=chat.Usage(7, 1),
    )
    run = state.start_run(f"我的{SECRET}", [{"role": "system", "content": f"提示词{SECRET}"}])
    limits = state.Limits(micro_yuan=RICH)
    helper = RecordingDesk(desk, get_weather=[leaky])
    tree = traced(play, agent, run, model, helper, limits, prompt_version=SECRET)
    assert_equal(
        "两个工具调用、四次请求，都留下了步骤",
        expected=(2, 4),
        actual=tuple(sum(s.kind == kind for s in tree.spans) for kind in ("tool", "request")),
    )
    named: list[Any] = []
    with tracing.trace(new_job(), "agent", named.extend):
        with tracing.span("tool", f"查{SECRET}"):
            pass
    assert_equal(
        f"步骤名写成「查{SECRET}」：没登记过的名字，只记长度",
        expected=f"unlisted({len(SECRET) + 1})",
        actual=next((step.name for step in named if step.kind == "tool"), None),
    )
    lines = "\n".join(store.to_line(step) for step in tree.spans)
    assert_equal(
        "系统提示词、问题、参数、工具结果、回答、报错原文、模型编出来的工具名和调用 ID、"
        "服务端返回的错误码和停止原因，都有同一段隐私。写进文件和日志的内容里出现了几次",
        expected=(0, 0),
        actual=(lines.count(SECRET), caplog.text.count(SECRET)),
    )


# ---- 第 3 步 ----


def test_percentile(metrics: ModuleType) -> None:
    """分位数取排好序的第 ⌈p% × 个数⌉ 个"""
    for values, p, expected in (
        ([], 95, None),
        ([7], 50, 7),
        ([30, 10, 20], 50, 20),
        ([4, 1, 3, 2], 50, 2),
        ([*range(20, 0, -1)], 95, 19),
        ([*range(1, 22)], 95, 20),
        ([400] * 18 + [6400] * 2, 95, 6400),
        ([1, 2, 3], 100, 3),
        ([*range(1, 101)], 7, 7),
    ):
        given = list(values)
        assert_equal(
            f"{len(values)} 个数的第 {p} 百分位。传入 {values}",
            expected=expected,
            actual=call_within(partial(metrics.percentile, given, p), seconds=2),
        )
        assert_equal("传入的列表不能被改动", expected=values, actual=given)


def request(tracing: ModuleType, **usage: int) -> Any:
    step = tracing.Span("r", "t", secrets.token_hex(8), "m", 1, "request", "chat", 0)
    step.set(**usage)
    return step


def make_task(
    tracing: ModuleType, store: ModuleType, status: str, *durations: float, **more: Any
) -> Any:
    """手写一次任务。durations 是每一段的耗时，usages、tools 是请求的用量和工具的状态。"""
    run_id = more.get("run_id", "r")
    lengths = durations or (100,)
    steps: list[Any] = []

    def add(kind: str, name: str, parent_id: str | None, started: float) -> Any:
        ids = (run_id, "t", secrets.token_hex(8), parent_id, len(steps) + 1)
        steps.append(tracing.Span(*ids, kind, name, started))
        return steps[-1]

    for number, duration in enumerate(lengths):
        last = number == len(lengths) - 1
        root = add("run", "agent", None, number * 90_000)
        root.duration_ms = duration
        root.set(run_status=status if last else "waiting_approval")
        if not last:
            wait = add("approval", "publish_notice", None, number * 90_000 + duration)
            wait.duration_ms = 90_000 - duration
            wait.set(decision="approved")
    for tool in more.get("tools", ()):
        step = add("tool", "get_weather", steps[0].span_id, 1)
        step.status = tool
        for state in more.get("executions", ()):
            add("execution", "get_weather", step.span_id, 1).status = state
    steps += [request(tracing, **usage) for usage in more.get("usages", ())]
    return store.Task(run_id, tuple(reversed(steps)))


def test_summarize(tracing: ModuleType, store: ModuleType, metrics: ModuleType) -> None:
    """费用按四种单价算，没上报是未知；没有结论的任务不进成功率，等人的时间不算耗时"""
    for title, usage, cost in (
        ("输入 10000，输出 200", (10_000, 0, 0, 200), "0.0216"),
        ("输入 10000，其中 9000 读缓存", (10_000, 9_000, 0, 200), "0.0054"),
        ("输入 10000，其中 6000 读缓存、3000 写缓存", (10_000, 6_000, 3_000, 200), "0.0123"),
        ("输入 3，其中 1 读缓存，输出 1", (3, 1, 0, 1), "0.0000122"),
        ("上报了 0", (0, 0, 0, 0), "0"),
        ("没有上报用量", None, None),
        ("只上报了输入", (10_000,), None),
    ):
        keys = ("input_tokens", "cached_tokens", "cache_write_tokens", "output_tokens")
        step = request(tracing, **dict(zip(keys, usage or (), strict=False)))
        split = metrics.token_split(step)
        actual = None if split is None else round(Decimal(metrics.cost_of(split)), 9)
        assert_equal(
            f"{title}：费用，单位元",
            expected=None if cost is None else Decimal(cost),
            actual=actual,
        )

    def task(status: str, *durations: float, **more: Any) -> Any:
        return make_task(tracing, store, status, *durations, **more)

    used = {
        "input_tokens": 1000,
        "cached_tokens": 600,
        "cache_write_tokens": 100,
        "output_tokens": 500,
    }
    tasks = [
        task("completed", 100, 250, usages=[used, used]),  # 停下来等确认，接着跑完
        task("completed", 200, tools=["ok", "ok", "error"], executions=["error", "error", "ok"]),
        task("refused", 50),
        task("failed", 900, usages=[{}, used]),
        task("waiting_approval", 5000, tools=["cancelled"]),
        task("cancelled", 7000),
    ]
    found = metrics.summarize(tasks)
    expected: dict[str, object] = {
        "tasks": 6,
        "settled": 4,
        "success_rate": 0.5,
        "failure_rate": 0.25,
        "refusal_rate": 0.25,
        "p50_ms": 200,
        "p95_ms": 900,
        "p50_wait_ms": 89_900,
        "split": {"fresh": 900, "cache_read": 1800, "cache_write": 300, "output": 1500},
        "tokens_per_task": 750,
        "cost_per_task": Decimal("0.002485"),
        "unreported": 1,
        "tool_failure_rate": 0.333333333,
    }

    def plain(value: Any) -> Any:
        return round(value, 9) if isinstance(value, (float, Decimal)) else value

    assert_equal(
        "6 次任务：2 次完成（其中一次分两段，中间等了 89.9 秒）、1 次拒答、1 次失败、"
        "1 次等确认、1 次被取消",
        expected=expected,
        actual={name: plain(getattr(found, name)) for name in expected},
    )
    empty = metrics.summarize([])
    assert_equal(
        "一次任务都没有：成功率、P95、每次费用、工具失败率",
        expected=(None, None, None, None),
        actual=(empty.success_rate, empty.p95_ms, empty.cost_per_task, empty.tool_failure_rate),
    )
    silent = metrics.summarize([task("completed", usages=[{}, {}])])
    assert_equal(
        "发了两次请求，都没有上报用量：每次任务的 token、费用，没上报的次数",
        expected=(None, None, 2),
        actual=(silent.tokens_per_task, silent.cost_per_task, silent.unreported),
    )


# ---- 第 4 步 ----


def test_keep(tracing: ModuleType, store: ModuleType, ops: ModuleType) -> None:
    """有步骤出错或者拒答的追踪全留，其他的按固定比例留"""
    tasks = [
        make_task(tracing, store, "completed", run_id=f"{number:032x}", tools=["ok"])
        for number in range(1000)
    ]
    kept = {task.run_id for task in tasks if ops.keep(task, 0.2)}
    assert_equal(
        "1000 次没出错的任务留 20%：留下的在 140 到 260 之间",
        expected=True,
        actual=140 <= len(kept) <= 260,
    )
    assert_equal(
        "同样的任务再判断一次，留下的是同一批",
        expected=kept,
        actual={task.run_id for task in tasks if ops.keep(task, 0.2)},
    )
    for rate, count in ((0, 0), (1, 1000)):
        assert_equal(
            f"比例是 {rate} 时留下几次",
            expected=count,
            actual=sum(ops.keep(task, rate) for task in tasks),
        )
    for title, task in (
        ("任务完成了，但中间有一个步骤出错", ("completed", ["error", "ok"])),
        ("模型拒答", ("refused", ["ok"])),
    ):
        status, tools = task
        made = make_task(tracing, store, status, tools=tools)
        assert_equal(f"{title}，比例是 0", expected=True, actual=ops.keep(made, 0))


SPLIT = """
import json, ops
users = [f"user-{n}" for n in range(2000)]
print(json.dumps([[u for u in users if ops.pick_version(u, e, p) == "new"]
                  for e, p in (("a", 10), ("a", 30), ("b", 10), ("a", 0), ("a", 100))]))
"""


def test_pick_version(ops: ModuleType, tmp_path: Path) -> None:
    """同一个用户一直用同一版，放量时已经在新版的不会换回去"""
    script = tmp_path / "split.py"
    script.write_text(SPLIT, encoding="utf-8")
    runs = []
    for seed in ("1", "2"):
        env = {"PYTHONPATH": str(target_dir()), "PYTHONHASHSEED": seed}
        done = run_python([str(script)], env=env, timeout=5)
        assert_equal(f"第 {seed} 次启动，脚本的退出码", expected=0, actual=done.returncode)
        runs.append(json.loads(done.stdout))
    assert_equal(
        "两次启动，分到新版的用户完全一样。不一样时，看看是不是用了随机数或自带的 hash()",
        expected=True,
        actual=runs[0] == runs[1],
    )
    ten, thirty, other, nobody, everybody = map(set, runs[0])
    assert_equal(
        "2000 个用户放 10%，分到新版的在 140 到 260 之间",
        expected=True,
        actual=140 <= len(ten) <= 260,
    )
    assert_equal("从 10% 放到 30%，从新版换回旧版的用户", expected=set(), actual=ten - thirty)
    assert_equal(
        "0% 和 100% 分到新版的人数", expected=(0, 2000), actual=(len(nobody), len(everybody))
    )
    assert_equal("换一个实验名，被选中的还是同一批人", expected=False, actual=ten == other)


def test_alerts(metrics: ModuleType, ops: ModuleType) -> None:
    """样本够，并且超过底线、明显高于平时才告警；高过上限时不和平时比，但样本仍然要够"""

    def window(count: int = 100, failure: float | None = 0, **more: Any) -> Any:
        values = {
            "tasks": count,
            "settled": count,
            "success_rate": None,
            "failure_rate": failure,
            "refusal_rate": 0.0,
            **{"p50_ms": 1, "p95_ms": 1, "p50_wait_ms": None},
            **{"split": {}, "tokens_per_task": 1.0},
            "cost_per_task": Decimal("0.01"),
            "unreported": 0,
            "tool_failure_rate": None,
        }
        return metrics.Metrics(**{**values, **more})

    usual = window(5000, 0.04, refusal_rate=0.01)
    for title, recent, expected in (
        ("失败 30%，平时 4%", window(100, 0.3), ["failure_rate"]),
        ("失败 7%，还不到平时的 2 倍", window(100, 0.07), []),
        ("拒答 3%，是平时的 3 倍，没到 5% 的底线", window(refusal_rate=0.03), []),
        ("失败 50%，但只有 19 次有结论", window(100, 0.5, settled=19), []),
        ("失败 50%，正好 20 次", window(20, 0.5), ["failure_rate"]),
        (
            "每次费用是平时的 2 倍，拒答 20%",
            window(cost_per_task=Decimal("0.02"), refusal_rate=0.2),
            ["refusal_rate", "cost_per_task"],
        ),
        ("没有费用数据", window(cost_per_task=None), []),
        ("失败 62.5%，高过上限，但只有 8 次", window(8, 0.625), []),
        (
            "100 次里只有 10 次有结论，费用是平时的 2 倍",
            window(settled=10, cost_per_task=Decimal("0.02")),
            ["cost_per_task"],
        ),
    ):
        assert_equal(
            f"{title}：触发的信号",
            expected=sorted(expected),
            actual=sorted(ops.check_alerts(recent, usual)),
        )
    for title, baseline in (
        ("没有平时的数据", window(0, None, refusal_rate=None, cost_per_task=None)),
        ("平时就失败 60%", window(5000, 0.6)),
    ):
        assert_equal(
            f"{title}，最近 100 次全部失败：触发的信号",
            expected=["failure_rate"],
            actual=ops.check_alerts(window(100, 1.0), baseline),
        )
    strict = (ops.Rule("failure_rate", above=0.01, times=1.1, min_tasks=5),)
    assert_equal(
        "传入自己的规则：高过 1% 和平时的 1.1 倍，至少 5 次。最近 6 次失败 5%",
        expected=["failure_rate"],
        actual=ops.check_alerts(window(6, 0.05), usual, strict),
    )


def test_gate(ops: ModuleType, replay: ModuleType, tmp_path: Path) -> None:
    """必过题、用量和通过数都合格才放行，否则列出全部原因，退出码是 1"""

    def report(*rows: tuple[str, bool, bool, int | None]) -> Any:
        return replay.Report(
            "v1",
            "v2",
            tuple(
                replay.Change(
                    name,
                    replay.Measurement(before, 100),
                    replay.Measurement(after, tokens),
                    ("stable_pass" if after else "regressed")
                    if before
                    else ("improved" if after else "stable_fail"),
                )
                for name, before, after, tokens in rows
            ),
        )

    good = (("city", False, True, 500), ("sum", True, True, 80))
    swapped = (("city", True, False, 9), ("sum", False, True, 9))
    fewer = (("city", True, False, 9), ("sum", True, True, 9))
    worst = (("city", True, False, 501), ("sum", True, True, None))
    # 最后一项是原因里要提到的
    cases: list[tuple[str, tuple[Any, ...], tuple[str, ...], tuple[str, ...]]] = [
        ("都通过，用量正好等于上限", good, ("city",), ()),
        ("必过的 city 没过，另一题补上了通过数", swapped, ("city",), ("city",)),
        ("必过的 salary 不在报告里", good, ("city", "salary"), ("salary",)),
        ("city 用了 501", (("city", True, True, 501),), (), ("city",)),
        ("city 没有上报用量", (("city", True, True, None),), (), ("city",)),
        ("没有必过题，但通过的少了一题", fewer, (), ("通过数",)),
        ("几个问题一起出现", worst, ("city",), ("city", "sum", "通过数")),
    ]
    for title, rows, must, mentions in cases:
        allowed = not mentions
        decision = ops.gate(report(*rows), must, 500)
        reasons = "\n".join(decision.reasons)
        assert_equal(
            f"{title}，上限 500：是否放行，有没有原因，原因里没有提到的",
            expected=(allowed, not allowed, []),
            actual=(decision.allowed, bool(reasons), [m for m in mentions if m not in reasons]),
        )
        path = tmp_path / "report.json"
        replay.save_report(report(*rows), path)
        argv = [str(path), "--must-pass", *must, "--token-limit", "500"]
        assert_equal(
            f"{title}：main 返回的退出码",
            expected=0 if allowed else 1,
            actual=call_within(partial(ops.main, argv), seconds=2),
        )
