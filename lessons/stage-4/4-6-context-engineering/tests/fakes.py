"""判题用的消息、计数办法和摘要函数。"""

import json
from collections.abc import Iterable, Sequence
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal

type Message = dict[str, Any]

SYSTEM: Message = {"role": "system", "content": "你是运营助手。"}


def count(message: Message) -> int:
    """和课程里的计数办法不同：正文的字数，加上工具名和参数的字数，每条另加 5。"""
    calls = message.get("tool_calls") or []
    called = sum(len(c["function"]["name"]) + len(c["function"]["arguments"]) for c in calls)
    return len(message.get("content") or "") + called + 5


def user(text: str) -> Message:
    return {"role": "user", "content": text}


def reply(text: str) -> Message:
    return {"role": "assistant", "content": text}


def group(*ids: str, length: int = 200) -> tuple[Message, ...]:
    """一条带调用的回复和它的全部结果。有多个调用时，结果按相反的顺序回来。"""
    calls = [
        {
            "id": call_id,
            "type": "function",
            "function": {"name": "read_report", "arguments": json.dumps({"month": index})},
        }
        for index, call_id in enumerate(ids, 1)
    ]
    results = [
        {
            "role": "tool",
            "tool_call_id": call_id,
            "content": f"{call_id} 的月报：".ljust(length, "。"),
        }
        for call_id in reversed(ids)
    ]
    return ({"role": "assistant", "content": None, "tool_calls": calls}, *results)


def flat(groups: Iterable[Sequence[Message]]) -> tuple[Message, ...]:
    return tuple(message for item in groups for message in item)


def ids_of(messages: Iterable[Message]) -> list[str]:
    """按顺序列出消息里出现的工具结果。"""
    return [message["tool_call_id"] for message in messages if message["role"] == "tool"]


def check_pairs(messages: Sequence[Message], where: str) -> None:
    waiting: list[str] = []
    for index, message in enumerate(messages):
        if message["role"] == "tool":
            assert_equal(
                f"{where}，第 {index} 条工具结果的 ID，属于还在等结果的调用",
                expected=True,
                actual=message["tool_call_id"] in waiting,
            )
            waiting.remove(message["tool_call_id"])
            continue
        assert_equal(f"{where}，第 {index} 条之前还没有结果的调用", expected=[], actual=waiting)
        waiting = [call["id"] for call in message.get("tool_calls") or []]
    assert_equal(f"{where}，结束时还没有结果的调用", expected=[], actual=waiting)


class Writer:
    """记下每次收到的材料。result 是异常就抛出。"""

    def __init__(self, result: str | Exception = "摘要：目标是比较收入。") -> None:
        self.result = result
        self.materials: list[str] = []

    async def __call__(self, material: str) -> str:
        self.materials.append(material)
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def total(context: ModuleType, value: Any) -> int:
    return sum(map(count, context.to_messages(value)))
