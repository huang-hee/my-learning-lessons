"""拿到一次回复后先看它怎么结束，再决定下一步。4.4 的循环每一轮都从这个判断开始。"""

from typing import Any


# region next-step
def next_step(message: dict[str, Any], finish_reason: str) -> str:
    if message.get("refusal") or finish_reason == "content_filter":
        return "停下：模型拒绝"
    if finish_reason not in ("stop", "tool_calls"):
        return "停下：回复不完整"
    if message.get("tool_calls"):
        return "执行工具，把结果发回去，再请求一次"
    return "校验文本，作为最终结果"


# endregion next-step


if __name__ == "__main__":
    call = {"id": "call_1", "type": "function", "function": {"name": "get_weather"}}
    wants_tool = {"content": None, "tool_calls": [call]}
    for title, message, finish_reason in (
        ("tool_calls，带调用", wants_tool, "tool_calls"),
        ("stop，只有文字", {"content": '{"category":"access"}'}, "stop"),
        ("length，文字没写完", {"content": '{"category":"acc'}, "length"),
        ("length，带调用", wants_tool, "length"),
        ("stop，refusal 有文字", {"content": None, "refusal": "我不能处理。"}, "stop"),
    ):
        print(f"{title} → {next_step(message, finish_reason)}")
