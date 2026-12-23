"""看清一份消息历史：逐条打印，检查每个工具调用是不是都有结果。"""

from collections.abc import Sequence

from chat import ChatMessage


def shorten(text: str, limit: int = 60) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else f"{text[:limit]}…（共 {len(text)} 字）"


# region print-history
def print_history(messages: Sequence[ChatMessage], *, start: int = 0) -> None:
    """打印从第 start 条开始的消息。序号就是它在列表里的位置。"""
    for index, message in enumerate(messages[start:], start):
        label = f"  [{index}] {message['role']:<9}"
        content = message.get("content")
        if message["role"] == "tool":
            print(f"{label} {message['tool_call_id']} → {shorten(content or '')}")
            continue
        if content:
            print(f"{label} {shorten(content)}")
        for call in message.get("tool_calls") or []:
            function = call["function"]
            print(f"{label} 调用 {function['name']} {function['arguments']} ({call['id']})")


# endregion print-history


# region find-problem
def find_problem(messages: Sequence[ChatMessage]) -> str | None:
    """历史合法时返回 None，否则说明哪一条不对。"""
    waiting: set[str] = set()
    for index, message in enumerate(messages):
        if message["role"] == "tool":
            if message["tool_call_id"] not in waiting:
                return f"第 {index} 条结果找不到对应的调用"
            waiting.remove(message["tool_call_id"])
            continue
        if waiting:
            return f"第 {index} 条之前，还有调用没有结果：{'、'.join(sorted(waiting))}"
        waiting = {call["id"] for call in message.get("tool_calls") or []}
    if waiting:
        return f"历史结束时，还有调用没有结果：{'、'.join(sorted(waiting))}"
    return None


# endregion find-problem
