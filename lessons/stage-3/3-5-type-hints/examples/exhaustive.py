"""用 assert_never 做穷尽检查：漏掉一种情况时由 mypy 指出。"""

# region events
from typing import Literal, TypedDict, assert_never


class TextDelta(TypedDict):
    type: Literal["text"]
    delta: str


class ToolStart(TypedDict):
    type: Literal["tool"]
    name: str


class Finished(TypedDict):
    type: Literal["finish"]
    reason: str


type StreamEvent = TextDelta | ToolStart | Finished
# endregion events


# region render
def render(event: StreamEvent) -> str:
    if event["type"] == "text":
        return event["delta"]
    if event["type"] == "tool":
        return f"[调用 {event['name']}]"
    if event["type"] == "finish":
        return f"[结束：{event['reason']}]"
    assert_never(event)


print(render({"type": "text", "delta": "你好"}))
print(render({"type": "tool", "name": "search"}))
print(render({"type": "finish", "reason": "stop"}))
# endregion render


# region forgot
def render_forgot(event: StreamEvent) -> str:
    match event["type"]:
        case "text":
            return event["delta"]
        case "tool":
            return f"[调用 {event['name']}]"
        case _:
            assert_never(event)


# endregion forgot


# region fallback
def render_fallback(event: StreamEvent) -> str:
    if event["type"] == "text":
        return event["delta"]
    return "[调用工具]"


print(render_fallback({"type": "finish", "reason": "stop"}))
# endregion fallback
