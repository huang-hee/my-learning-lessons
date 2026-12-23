"""判题用的替身：虚拟时间的事件循环、按剧本回复的模型、记下每次执行的工具台。"""

import asyncio
import json
import selectors
from collections import deque
from collections.abc import Coroutine, Mapping, Sequence
from copy import deepcopy
from dataclasses import dataclass
from types import ModuleType
from typing import Any

from lesson_kit import call_within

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
    """每个工具的回应由 outcomes 决定：字典是结果，lost 是没收到回应，数字是先等几秒。"""

    def __init__(self, target: ModuleType, **outcomes: list[object]) -> None:
        self.interrupted: type[Exception] = target.ToolInterrupted
        self.tools: Mapping[str, Any] = {
            "get_weather": target.Tool("read"),
            "calculator": target.Tool("read"),
            "save_draft": target.Tool("write", idempotent=True),
            "send_email": target.Tool("write"),
            "publish_notice": target.Tool("write", needs_approval=True),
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
            if item == "lost":
                raise self.interrupted("没有收到回应")
            assert isinstance(item, (int, float))
            await asyncio.sleep(item)
        return {"ok": name}


@dataclass
class Tree:
    """按编号整理好的步骤，方便判题查上下级。"""

    spans: list[Any]

    def children(self, parent: Any, kind: str | None = None) -> list[Any]:
        wanted = None if parent is None else parent.span_id
        found = [s for s in self.spans if s.parent_id == wanted and kind in (None, s.kind)]
        return sorted(found, key=lambda step: (step.started_at_ms, step.seq))

    def outline(self, parent: Any = None) -> list[Any]:
        """每个步骤写成 (种类, 状态, 错误码, 下级)。"""
        return [
            (step.kind, step.status, step.error, self.outline(step))
            for step in self.children(parent)
        ]
