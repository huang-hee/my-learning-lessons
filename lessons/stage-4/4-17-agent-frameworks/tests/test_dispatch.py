"""用注入的模型和工具观察两种调度器的实际行为。"""

from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import contextmanager
from threading import Lock
from typing import Protocol

import pytest
from conftest import Target
from langgraph.errors import GraphRecursionError
from langgraph.graph.state import CompiledStateGraph
from langsmith import tracing_context
from lesson_kit import assert_equal, call_within, explain

type Model = Callable[[str, str | None], object]
type Tool = Callable[[str], str]


class Runner(Protocol):
    def __call__(
        self, request: str, model: Model, lookup: Tool, *, max_rounds: int
    ) -> dict[str, object]: ...


def check_lookup(target: Target, run: Runner) -> None:
    for content in ("补贴上限 176 元", ""):
        check_lookup_content(target, run, content)


def check_lookup_content(target: Target, run: Runner, content: str) -> None:
    requests: list[tuple[str, str | None]] = []
    codes: list[str] = []

    def model(request: str, observation: str | None) -> object:
        requests.append((request, observation))
        if observation is None:
            return target.support.Lookup("TR-91")
        return target.support.Answer(f"查到：{observation}")

    def lookup(code: str) -> str:
        codes.append(code)
        return content

    result = call_within(
        lambda: run("去外地的补贴？", model, lookup, max_rounds=2),
        seconds=4,
        note="查询成功后应带着工具结果回到模型，再收到最终回复后结束",
    )
    assert_equal("查询工具收到模型指定的制度编号", expected=["TR-91"], actual=codes)
    assert_equal(
        "第二轮模型需要收到工具结果和原始问题",
        expected=[("去外地的补贴？", None), ("去外地的补贴？", content)],
        actual=requests,
    )
    assert_equal(
        "最后一轮仍可完成回答",
        expected=("done", 2, f"查到：{content}", ("model:lookup", "tool:ok", "model:answer")),
        actual=(result["status"], result["rounds"], result["answer"], result["trace"]),
    )
    assert_equal("回答后仍保留工具查到的原文", expected=content, actual=result.get("observation"))


def check_answer(target: Target, run: Runner) -> None:
    requests: list[tuple[str, str | None]] = []
    codes: list[str] = []

    def model(request: str, observation: str | None) -> object:
        requests.append((request, observation))
        return target.support.Answer(f"答：{request}")

    def lookup(code: str) -> str:
        codes.append(code)
        return "多余的查询"

    result = call_within(lambda: run("取消查阅", model, lookup, max_rounds=1), seconds=4)
    assert_equal("模型直接答复后不再查询", expected=[], actual=codes)
    assert_equal("模型直接答复后不再调用模型", expected=[("取消查阅", None)], actual=requests)
    assert_equal(
        "收到回答就进入完成状态，即使这一轮已经用完额度",
        expected=("done", 1, "答：取消查阅", ("model:answer",)),
        actual=(result["status"], result["rounds"], result["answer"], result["trace"]),
    )


def check_budget(target: Target, run: Runner) -> None:
    for limit in (0, 1, 12, 40):
        check_budget_limit(target, run, limit)


def check_budget_limit(target: Target, run: Runner, limit: int) -> None:
    requests: list[tuple[str, str | None]] = []
    codes: list[str] = []

    def model(request: str, observation: str | None) -> object:
        requests.append((request, observation))
        return target.support.Lookup(f"规则-{len(requests)}")

    def lookup(code: str) -> str:
        codes.append(code)
        return f"{code}的内容"

    result = call_within(lambda: run("连续检索", model, lookup, max_rounds=limit), seconds=4)
    assert_equal(f"上限为 {limit} 时检查实际模型调用次数", expected=limit, actual=len(requests))
    assert_equal(
        f"上限为 {limit} 时已发出的查询应全部执行",
        expected=[f"规则-{n}" for n in range(1, limit + 1)],
        actual=codes,
    )
    assert_equal(
        "每次新的运行都从空观察开始",
        expected=[None, *(f"规则-{n}的内容" for n in range(1, limit))] if limit else [],
        actual=[seen for _, seen in requests],
    )
    trace = ("model:lookup", "tool:ok") * limit + ("budget:stop",)
    assert_equal(
        "耗尽轮数进入预算终态并留下原因",
        expected=("budget", limit, None, trace),
        actual=(result["status"], result["rounds"], result["answer"], result["trace"]),
    )
    assert_equal(
        "预算耗尽时保留最后一次查到的原文，没查过时为 None",
        expected=f"规则-{limit}的内容" if limit else None,
        actual=result.get("observation"),
    )


def check_failure(target: Target, run: Runner) -> None:
    requests: list[str] = []
    codes: list[str] = []

    def model(request: str, observation: str | None) -> object:
        requests.append(request)
        return target.support.Lookup("TR-83")

    def lookup(code: str) -> str:
        codes.append(code)
        raise target.support.ToolUnavailable(f"{code} 暂时打不开")

    result = call_within(lambda: run("查高铁报销", model, lookup, max_rounds=1), seconds=4)
    assert_equal("工具出错后不继续问模型", expected=["查高铁报销"], actual=requests)
    assert_equal("工具出错后不重试工具", expected=["TR-83"], actual=codes)
    assert_equal(
        "保留工具失败终态、错误文字和事件",
        expected=("tool_error", 1, None, "TR-83 暂时打不开", ("model:lookup", "tool:error")),
        actual=(
            result["status"],
            result["rounds"],
            result["answer"],
            result["error"],
            result["trace"],
        ),
    )


def test_manual_lookup(target: Target) -> None:
    """手写循环把查到的内容送回模型，再返回模型的答案。"""
    check_lookup(target, target.manual.run_manual)


def test_manual_answer(target: Target) -> None:
    """手写循环收到直接回答时，不执行查询也不再问模型。"""
    check_answer(target, target.manual.run_manual)


def test_manual_budget(target: Target) -> None:
    """手写循环在每次问模型之前检查轮数，耗尽时报告预算终态。"""
    check_budget(target, target.manual.run_manual)


def test_manual_failure(target: Target) -> None:
    """手写循环遇到查询工具失败时保留错误并停止。"""
    check_failure(target, target.manual.run_manual)


def check_graph_entry(
    run: Runner, request: str, model: Model, lookup: Tool, *, max_rounds: int
) -> dict[str, object]:
    active_runs = 0
    outside_graph: set[str] = set()
    lock = Lock()

    @contextmanager
    def graph_running() -> Iterator[None]:
        nonlocal active_runs
        with lock:
            active_runs += 1
        try:
            yield
        finally:
            with lock:
                active_runs -= 1

    # 编译图的 invoke 和 ainvoke 分别从 stream 和 astream 消费执行结果。
    # 观察一次图运行的起止，节点可以把模型或工具调用交给其他线程。
    stream = CompiledStateGraph.stream
    astream = CompiledStateGraph.astream

    def observe_stream[**P](call: Callable[P, Iterator[object]]) -> Callable[P, Iterator[object]]:
        def observed(*args: P.args, **kwargs: P.kwargs) -> Iterator[object]:
            with graph_running():
                yield from call(*args, **kwargs)

        return observed

    def observe_astream[**P](
        call: Callable[P, AsyncIterator[object]],
    ) -> Callable[P, AsyncIterator[object]]:
        async def observed(*args: P.args, **kwargs: P.kwargs) -> AsyncIterator[object]:
            with graph_running():
                async for part in call(*args, **kwargs):
                    yield part

        return observed

    def note_call(action: str) -> None:
        with lock:
            if active_runs == 0:
                outside_graph.add(action)

    def graph_model(question: str, observation: str | None) -> object:
        note_call("模型调用")
        return model(question, observation)

    def graph_tool(code: str) -> str:
        note_call("工具调用")
        return lookup(code)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(CompiledStateGraph, "stream", observe_stream(stream))
        patch.setattr(CompiledStateGraph, "astream", observe_astream(astream))
        result = run(request, graph_model, graph_tool, max_rounds=max_rounds)

    assert_equal(
        "请让 run_graph 运行编译后的图来调度模型和工具，下面的调用发生在图运行之外",
        expected=[],
        actual=sorted(outside_graph),
    )
    return result


def check_graph(target: Target, check: Callable[[Target, Runner], None]) -> None:
    def run_compiled(
        request: str, model: Model, lookup: Tool, *, max_rounds: int
    ) -> dict[str, object]:
        graph = target.workflow.build_graph(model, lookup)
        assert_equal(
            "交付的流程可通过 LangGraph 运行",
            expected=True,
            actual=isinstance(graph, CompiledStateGraph),
        )
        result: dict[str, object] = graph.invoke(
            target.support.initial_state(request, max_rounds),
            {"recursion_limit": 10 * max_rounds + 10},
            version="v2",
        ).value
        return result

    def run_entry(
        request: str, model: Model, lookup: Tool, *, max_rounds: int
    ) -> dict[str, object]:
        return check_graph_entry(
            target.workflow.run_graph, request, model, lookup, max_rounds=max_rounds
        )

    with tracing_context(enabled=False, parent=False):
        try:
            check(target, run_compiled)
            check(target, run_entry)
        except GraphRecursionError:
            raise AssertionError(
                explain(
                    "先检查图的步数上限能否覆盖每轮经过的节点和退出检查，再检查回环能否停止",
                    expected="按模型轮数和业务分支返回最终状态",
                    actual="图先达到执行步数上限，抛出 GraphRecursionError",
                )
            ) from None


def test_graph_lookup(target: Target) -> None:
    """框架流程把查到的内容送回模型，再返回模型的答案。"""
    check_graph(target, check_lookup)


def test_graph_answer(target: Target) -> None:
    """框架流程收到直接回答时，不执行查询也不再问模型。"""
    check_graph(target, check_answer)


def test_graph_budget(target: Target) -> None:
    """框架流程在每次问模型之前检查轮数，耗尽时报告预算终态。"""
    check_graph(target, check_budget)


def test_graph_failure(target: Target) -> None:
    """编译后的框架流程遇到查询工具失败时保留错误并停止。"""
    check_graph(target, check_failure)
