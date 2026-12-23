"""输出上限太小时，工具调用会写到一半。请求本机的模拟模型，它把一个字符算一个 token。"""

import json
from typing import Any

from chat_http import ask
from lesson_kit import start_mock_llm
from use_solution import round_tools

QUESTION = "[[scenario:weather-and-bill]] 查上海天气，并算 0.10 元 × 3。"


# region truncated
def show(base_url: str, limit: int) -> None:
    messages: list[dict[str, Any]] = [{"role": "user", "content": QUESTION}]
    tools = round_tools.tool_definitions()
    body = {"model": "mock", "messages": messages, "tools": tools, "max_completion_tokens": limit}
    choice = ask(base_url, body)
    print(f"上限 {limit}：finish_reason={choice['finish_reason']}")
    calls = round_tools.read_tool_calls(choice["message"])
    for _, name, arguments in calls:
        print(f"  收到 {name} {arguments}")

    results = [round_tools.execute_tool(name, arguments) for _, name, arguments in calls]
    print(f"  不看结束原因就执行：{json.dumps(results, ensure_ascii=False)}")
    try:
        round_tools.build_followup(messages, choice["message"], choice["finish_reason"])
    except round_tools.IncompleteReply as error:
        print(f"  先看结束原因：{error}")


# endregion truncated


if __name__ == "__main__":
    with start_mock_llm() as mock:
        show(mock.base_url, 55)
        show(mock.base_url, 30)
