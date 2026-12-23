"""判题用的替身：虚拟时间的事件循环、按剧本回复的模型、记下每次执行的工具台。"""

import asyncio
import json
import selectors
from collections import deque
from collections.abc import Coroutine, Mapping, Sequence
from copy import deepcopy
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, call_within

type Message = dict[str, Any]


class Clock:
    now = 1000.0

    def read(self) -> float:
        return self.now


class SkippingSelector(selectors.DefaultSelector):
    """事件循环要等 N 秒时不真的等，把时钟拨快 N 秒。"""

    clock: Clock

    def select(self, timeout: float | None = None) -> Any:
        if timeout is None or timeout <= 0:
            return super().select(timeout)
        events = super().select(0)
        if not events:
            self.clock.now += timeout
        return events


class VirtualLoop(asyncio.SelectorEventLoop):
    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        selector = SkippingSelector()
        selector.clock = clock
        super().__init__(selector)

    def time(self) -> float:
        return self.clock.now


def run_virtual(clock: Clock, coroutine: Coroutine[Any, Any, Any]) -> Any:
    def play() -> Any:
        with asyncio.Runner(loop_factory=lambda: VirtualLoop(clock)) as runner:
            return runner.run(coroutine)

    return call_within(play, seconds=4)


def text(content: str | None, *, reason: str = "stop") -> Message:
    return {"message": {"role": "assistant", "content": content}, "finish_reason": reason}


def call(call_id: str, name: str, **arguments: str) -> Message:
    function = {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)}
    return {"id": call_id, "type": "function", "function": function}


def request_tools(*calls: Message) -> Message:
    message = {"role": "assistant", "content": None, "tool_calls": list(calls)}
    return {"message": message, "finish_reason": "tool_calls"}


class ScriptedModel:
    """按顺序给出回复。数字表示先等这么多秒，异常会抛出，usage 默认没有上报。"""

    def __init__(self, *script: Message | Exception | float, usage: object = None) -> None:
        self.script = deque(script)
        self.usage = usage
        self.requests: list[list[Message]] = []
        self.times: list[float] = []

    async def __call__(self, messages: Sequence[Message], max_output: int) -> Message:
        self.requests.append(deepcopy(list(messages)))
        self.times.append(asyncio.get_running_loop().time())
        while self.script:
            item = self.script.popleft()
            if isinstance(item, Exception):
                raise item
            if isinstance(item, dict):
                return {"usage": self.usage, **deepcopy(item)}
            await asyncio.sleep(item)
        return {"usage": self.usage, **text("多请求了一次")}


class RecordingDesk:
    """outcomes 决定每个工具的回应：字典是结果，lost 是没收到回应，数字是先等几秒，异常会抛出。"""

    def __init__(self, target: ModuleType, **outcomes: list[object]) -> None:
        self.interrupted: type[Exception] = target.ToolInterrupted
        self.tools: Mapping[str, Any] = {
            "look": target.Tool("read"),
            "other": target.Tool("read"),
            "save": target.Tool("write", idempotent=True),
            "send": target.Tool("write"),
            "publish": target.Tool("write", needs_approval=True),
            "peek": target.Tool("read", needs_approval=True),
        }
        self.outcomes = {name: deque(items) for name, items in outcomes.items()}
        self.done: list[str] = []
        self.keys: dict[str, list[str]] = {}

    async def call(self, name: str, arguments: str, key: str) -> dict[str, object]:
        self.done.append(name)
        self.keys.setdefault(name, []).append(key)
        planned = self.outcomes.get(name)
        while planned:
            item = planned.popleft()
            if isinstance(item, dict):
                return item
            if isinstance(item, Exception):
                raise item
            if item == "lost":
                raise self.interrupted("没有收到回应")
            assert isinstance(item, (int, float))
            await asyncio.sleep(item)
        return {"ok": name}


def check_history(messages: Sequence[Message], where: str) -> None:
    """每个工具调用后面都要紧跟它的结果，一个调用一条，不多不少。"""
    waiting: list[str] = []
    for index, message in enumerate(messages):
        if message["role"] == "tool":
            assert_equal(
                f"{where}第 {index} 条工具结果的 ID，属于还在等结果的调用",
                expected=True,
                actual=message.get("tool_call_id") in waiting,
            )
            waiting.remove(message["tool_call_id"])
            continue
        assert_equal(f"{where}第 {index} 条之前，还没有结果的调用", expected=[], actual=waiting)
        waiting = [item["id"] for item in message.get("tool_calls") or []]
    assert_equal(f"{where}结束时，还没有结果的调用", expected=[], actual=waiting)


def check_run(run: Any, model: ScriptedModel) -> None:
    for number, request in enumerate(model.requests, 1):
        check_history(request, f"第 {number} 次请求的消息里，")
    check_history(run.messages, "停下之后的 run.messages 里，")


def results_of(run: Any) -> list[Any]:
    return [json.loads(m["content"]) for m in run.messages if m["role"] == "tool"]


def error_code(result: Any) -> object:
    error = result.get("error") if isinstance(result, dict) else None
    return error.get("code") if isinstance(error, dict) else None
