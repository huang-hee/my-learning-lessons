"""同一次调用和结果，在三种接口里的写法。只组装数据，不发请求。"""

import json
from typing import Any

CALL_ID, NAME, ARGUMENTS = "call_1", "get_weather", {"city": "上海"}
RESULT = {"city": "上海", "temperature_c": 22, "condition": "多云"}


# region chat
def chat_completions(content: str) -> list[dict[str, Any]]:
    function = {"name": NAME, "arguments": json.dumps(ARGUMENTS, ensure_ascii=False)}
    return [
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [{"id": CALL_ID, "type": "function", "function": function}],
        },
        {"role": "tool", "tool_call_id": CALL_ID, "content": content},
    ]


# endregion chat


# region responses
def responses(content: str) -> list[dict[str, Any]]:
    arguments = json.dumps(ARGUMENTS, ensure_ascii=False)
    return [
        {"type": "function_call", "call_id": CALL_ID, "name": NAME, "arguments": arguments},
        {"type": "function_call_output", "call_id": CALL_ID, "output": content},
    ]


# endregion responses


# region anthropic
def anthropic(content: str) -> list[dict[str, Any]]:
    call = {"type": "tool_use", "id": CALL_ID, "name": NAME, "input": ARGUMENTS}
    result = {"type": "tool_result", "tool_use_id": CALL_ID, "content": content}
    return [
        {"role": "assistant", "content": [call]},
        {"role": "user", "content": [result]},
    ]


# endregion anthropic


if __name__ == "__main__":
    text = json.dumps(RESULT, ensure_ascii=False)
    for title, build in (
        ("Chat Completions", chat_completions),
        ("Responses", responses),
        ("Anthropic Messages", anthropic),
    ):
        print(title)
        for item in build(text):
            print(f"  {json.dumps(item, ensure_ascii=False)}")
