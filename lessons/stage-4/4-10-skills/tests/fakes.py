"""判题用的虚构 Skill、消息，和几个看结果的小函数。不规定学习者写什么文字。"""

import json
from collections import deque
from collections.abc import Sequence
from copy import deepcopy
from pathlib import Path
from typing import Any

from lesson_kit import assert_equal, call_within

type Message = dict[str, Any]

BODY = (
    '# 查凭证\n\n1. 问清 "凭证" 编号。\n2. 读 references/policy.md。\n\n---\n\n分隔线之后还有一段。'
)
POLICY = "# 凭证规则\n\n- P7 蓝色凭证保存三年。\n"
OTHER_BODY = "# 合计费用\n\n1. 按项目归组。\n2. 报告合计。"
DESCRIPTIONS = {
    "fee-summary": "汇总：凭证金额",
    "voucher-lookup": "查询凭证规则。 问到凭证保存多久时使用。",
}


def write(path: Path, content: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


def make_skills(root: Path) -> Path:
    write(
        root / "voucher-lookup/SKILL.md",
        "---\nname: voucher-lookup\ndescription: >-\n  查询凭证规则。\n  问到凭证保存多久时使用。\n"
        f"license: MIT\nmetadata:\n  version: '1.0'\n---\n\n{BODY}\n",
    )
    write(root / "voucher-lookup/references/policy.md", POLICY)
    write(root / "voucher-lookup/references/archive.md", "旧规则：A1 已经作废。")
    write(
        root / "fee-summary/SKILL.md",
        f'---\nname: fee-summary\ndescription: "汇总：凭证金额"\n---\n{OTHER_BODY}\n',
    )
    write(root / "README.md", "这里放团队的 Skill。")
    return root


def strings(value: object) -> list[str]:
    """一个结果里的全部文字，不管放在哪个字段。"""
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in strings(item)]
    if isinstance(value, (list, tuple)):
        return [text for item in value for text in strings(item)]
    return []


def holds(value: object, text: str) -> bool:
    """结果里有没有这段文字。工具结果是 JSON 文本，也按解析之前的样子找一遍。"""
    escaped = json.dumps(text, ensure_ascii=False)[1:-1]
    return any(text in item or escaped in item for item in strings(value))


def count_body(messages: Sequence[Message], text: str = BODY) -> int:
    return sum(holds(message.get("content"), text) for message in messages)


def call(call_id: str, tool: str, /, **arguments: str) -> Message:
    function = {"name": tool, "arguments": json.dumps(arguments, ensure_ascii=False)}
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [{"id": call_id, "type": "function", "function": function}],
    }


def result(call_id: str, value: object) -> Message:
    content = json.dumps(value, ensure_ascii=False)
    return {"role": "tool", "tool_call_id": call_id, "content": content}


def text(role: str, content: str) -> Message:
    return {"role": role, "content": content}


SYSTEM = text("system", "你是助手。")


def execute(session: Any, tool: str, arguments: str | dict[str, str]) -> Any:
    raw = arguments if isinstance(arguments, str) else json.dumps(arguments, ensure_ascii=False)
    return call_within(lambda: session.execute(tool, raw), seconds=3)


def activate(session: Any, name: str = "voucher-lookup") -> Any:
    return execute(session, "activate_skill", {"name": name})


def is_error(value: object) -> bool:
    return isinstance(value, dict) and "error" in value


def check_pairs(messages: Sequence[Message], where: str) -> None:
    """每个工具调用后面都要紧跟它的结果，一个调用一条。"""
    waiting: list[str] = []
    for index, message in enumerate(messages):
        if message["role"] == "tool":
            if message.get("tool_call_id") not in waiting:
                assert_equal(
                    f"{where}的第 {index} 条是工具结果，前面没有等着它的调用",
                    expected=f"ID 属于 {waiting}",
                    actual=message.get("tool_call_id"),
                )
            waiting.remove(str(message["tool_call_id"]))
            continue
        assert_equal(
            f"{where}的第 {index} 条之前，还没有结果的调用。缺了结果，接口会返回 400",
            expected=[],
            actual=waiting,
        )
        waiting = [item["id"] for item in message.get("tool_calls") or []]
    assert_equal(f"{where}结束时，还没有结果的调用", expected=[], actual=waiting)


class ScriptedModel:
    """按顺序给出准备好的回复，记下每次收到的消息，并检查历史是否合法。"""

    def __init__(self, *replies: Message) -> None:
        self.replies = deque(replies)
        self.requests: list[list[Message]] = []

    def __call__(self, messages: Sequence[Message]) -> dict[str, Any]:
        self.requests.append(deepcopy(list(messages)))
        check_pairs(self.requests[-1], f"第 {len(self.requests)} 次请求的消息")
        message = self.replies.popleft() if self.replies else text("assistant", "多请求了一次")
        reason = "tool_calls" if message.get("tool_calls") else "stop"
        return {"message": deepcopy(message), "finish_reason": reason}
