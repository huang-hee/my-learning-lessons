"""流式响应里的工具调用分成很多片，按 index 拼回完整的调用。"""

import json
from typing import Any

# region chunks
# 每一项是一个分片里的 choices[0].delta.tool_calls，两次调用的片段交错到达
CHUNKS: list[list[dict[str, Any]]] = [
    [{"index": 0, "id": "call_a", "function": {"name": "get_weather", "arguments": ""}}],
    [{"index": 1, "id": "call_b", "function": {"name": "calculate_bill", "arguments": ""}}],
    [{"index": 0, "function": {"arguments": '{"ci'}}],
    [{"index": 1, "function": {"arguments": '{"unit_price":"0.10",'}}],
    [{"index": 0, "function": {"arguments": 'ty":"上海"}'}}],
    [{"index": 1, "function": {"arguments": '"quantity":3}'}}],
]
# endregion chunks


# region merge
def merge(chunks: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    calls: dict[int, dict[str, Any]] = {}
    for deltas in chunks:
        for delta in deltas:
            call = calls.setdefault(
                delta["index"],
                {"id": "", "type": "function", "function": {"name": "", "arguments": ""}},
            )
            function = delta.get("function", {})
            call["id"] = delta.get("id") or call["id"]
            call["function"]["name"] = function.get("name") or call["function"]["name"]
            call["function"]["arguments"] += function.get("arguments") or ""
    return [calls[index] for index in sorted(calls)]


# endregion merge


def parses(text: str) -> bool:
    try:
        json.loads(text)
    except ValueError:
        return False
    return True


if __name__ == "__main__":
    for count in range(3, len(CHUNKS) + 1):
        arguments = [call["function"]["arguments"] for call in merge(CHUNKS[:count])]
        states = [f"{text}（{'完整' if parses(text) else '不完整'}）" for text in arguments]
        print(f"收到 {count} 片：{'　'.join(states)}")
