"""「查制度，等人批准，再发送」的判题：停下、重启、发送中断，两种实现各查一遍。"""

import importlib.util
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any, Protocol

import pytest
from conftest import Target, as_state, tracing_switched_on
from langgraph.checkpoint.memory import InMemorySaver
from langsmith import tracing_context, utils
from lesson_kit import assert_equal, call_within, explain

SECONDS = 4


class Office:
    """查制度和收信的一方，记下每一次调用。"""

    def __init__(self) -> None:
        self.reads: list[str] = []
        self.sends: list[tuple[str, str]] = []
        self.failures = 0

    def read(self, topic: str) -> str:
        self.reads.append(topic)
        return f"{topic}每天 {len(self.reads)}80 元"

    def send(self, text: str, key: str) -> str:
        self.sends.append((text, key))
        if self.failures:
            self.failures -= 1
            raise ConnectionError("信发出去了，没有收到回应")
        return "回执 7"


class Desk(Protocol):
    """一种实现。每次调用都像刚启动的进程：只能靠存下来的东西。"""

    def start(self, id_: str, topic: str) -> dict[str, Any]: ...
    def resume(self, id_: str, decision: str) -> dict[str, Any]: ...


class ManualDesk:
    def __init__(self, target: Target, office: Office, folder: Path) -> None:
        self.target, self.office, self.folder = target, office, folder

    def fresh(self) -> ModuleType:
        """重新加载一份 manual_notice，模块里的变量都回到初始值。"""
        spec = importlib.util.spec_from_file_location(
            "manual_notice_restarted", self.target.manual_notice.__file__ or ""
        )
        assert spec and spec.loader
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def start(self, id_: str, topic: str) -> dict[str, Any]:
        path = self.folder / f"{id_}.json"
        notice = as_state(self.fresh().start_notice(path, topic, self.office.read), "start_notice")
        if not path.exists():
            pytest.fail(
                explain(
                    "停下之前要把状态写进 path 指向的文件，重启后才读得到",
                    expected=f"有 {path.name} 这个文件",
                    actual="没有这个文件",
                )
            )
        return notice

    def resume(self, id_: str, decision: str) -> dict[str, Any]:
        path = self.folder / f"{id_}.json"
        notice = self.fresh().resume_notice(path, decision, self.office.send)
        return as_state(notice, "resume_notice")


class GraphDesk:
    def __init__(self, target: Target, office: Office) -> None:
        self.module, self.office, self.saver = target.graph_notice, office, InMemorySaver()

    def fresh(self) -> Any:
        """重新构建一张图，只有检查点是原来的。"""
        return self.module.build_notice_graph(self.office.read, self.office.send, self.saver)

    def start(self, id_: str, topic: str) -> dict[str, Any]:
        notice = as_state(self.module.start_notice(self.fresh(), id_, topic), "start_notice")
        snapshot = self.fresh().get_state({"configurable": {"thread_id": id_}})
        assert_equal(
            "查完之后，这个 thread_id 的检查点里应有一个等着回答的 interrupt",
            expected=1,
            actual=len(snapshot.interrupts),
        )
        return notice

    def resume(self, id_: str, decision: str) -> dict[str, Any]:
        notice = self.module.resume_notice(self.fresh(), id_, decision)
        return as_state(notice, "resume_notice")


type MakeDesk = Callable[[Office], Desk]


def within[T](call: Callable[[], T]) -> T:
    return call_within(call, seconds=SECONDS)


def check_pause(make: MakeDesk) -> None:
    office = Office()
    desk = make(office)
    notice = within(lambda: desk.start("a", "住宿"))
    assert_equal("按主题查一次制度", expected=["住宿"], actual=office.reads)
    policy = "住宿每天 180 元"
    seen = notice.get("policy")
    assert_equal("停下时还没有回执", expected=None, actual=notice.get("receipt"))
    assert_equal("批准之前不发送", expected=[], actual=office.sends)

    within(lambda: desk.start("b", "交通"))
    notice = within(lambda: desk.resume("a", "approve"))
    assert_equal("重启后不再查制度", expected=["住宿", "交通"], actual=office.reads)
    assert_equal("停下时返回查到的制度", expected=policy, actual=seen)
    sent = [text for text, _ in office.sends]
    assert_equal("发送的是停下之前查到的内容", expected=[f"住宿：{policy}"], actual=sent)
    assert_equal("返回里有回执", expected="回执 7", actual=notice.get("receipt"))


def check_send_once(make: MakeDesk) -> None:
    office = Office()
    desk = make(office)
    for id_ in ("a", "b", "c"):
        within(lambda id_=id_: desk.start(id_, "住宿"))  # type: ignore[misc]

    notice = within(lambda: desk.resume("a", "reject"))
    assert_equal("拒绝之后没有回执", expected=None, actual=notice.get("receipt"))
    within(lambda: desk.resume("a", "approve"))
    assert_equal("拒绝之后不发送，再点同意也不行", expected=[], actual=office.sends)

    office.failures = 1
    try:
        within(lambda: desk.resume("b", "approve"))
    except ConnectionError:
        pass
    assert_equal("同意之后发送一次，断线就停下", expected=1, actual=len(office.sends))
    notice = within(lambda: desk.resume("b", "reject"))  # 信已经发过，这时改口也晚了
    note = "已经同意并且发过一次，重启之后不管传什么决定都要补发，得到回执"
    assert_equal(note, expected="回执 7", actual=notice.get("receipt"))
    keys = [key for _, key in office.sends]
    assert_equal("补发用原来的幂等键，对方才认得出", expected=[keys[0]] * 2, actual=keys)

    notice = within(lambda: desk.resume("b", "approve"))
    assert_equal("已经发完，再点一次不会重发", expected=2, actual=len(office.sends))
    assert_equal("再点一次，返回原来的回执", expected="回执 7", actual=notice.get("receipt"))

    within(lambda: desk.resume("c", "approve"))
    different = office.sends[-1][1] != keys[0]
    assert_equal("不同的通知用不同的幂等键", expected=True, actual=different)


def test_manual_pause(target: Target, tmp_path: Path) -> None:
    """手写版查完制度就停下，状态写进文件，重启后接着发送。"""
    check_pause(lambda office: ManualDesk(target, office, tmp_path))


def test_manual_send_once(target: Target, tmp_path: Path) -> None:
    """手写版拒绝后不发送，同意之后发送中断，重启后用原来的键补发，发完不再发。"""
    check_send_once(lambda office: ManualDesk(target, office, tmp_path))


def test_graph_pause(target: Target) -> None:
    """框架版停在 interrupt，换一张图、用同一份检查点能接着发送，运行时不上报。"""
    with tracing_context(enabled=False, parent=False):
        check_pause(lambda office: GraphDesk(target, office))

    seen: list[bool] = []

    class Watched(Office):
        def read(self, topic: str) -> str:
            seen.append(bool(utils.tracing_is_enabled()))
            return super().read(topic)

        def send(self, text: str, key: str) -> str:
            seen.append(bool(utils.tracing_is_enabled()))
            return super().send(text, key)

    graph, id_ = target.graph_notice, "tracing"
    office, saver = Watched(), InMemorySaver()
    with tracing_switched_on():
        graph.start_notice(graph.build_notice_graph(office.read, office.send, saver), id_, "住宿")
        graph.resume_notice(
            graph.build_notice_graph(office.read, office.send, saver), id_, "approve"
        )
    note = "终端里设了 LANGSMITH_TRACING=true，查制度和发送的时候也不能上报"
    assert_equal(note, expected=[False, False], actual=seen)


def test_graph_send_once(target: Target) -> None:
    """框架版拒绝后不发送，同意之后发送中断，重启后用原来的键补发，发完不再发。"""
    with tracing_context(enabled=False, parent=False):
        check_send_once(lambda office: GraphDesk(target, office))
