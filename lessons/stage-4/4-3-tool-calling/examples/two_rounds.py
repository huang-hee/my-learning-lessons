"""把本节的结果送回去再请求一次：4.4 的循环就是重复这两步。请求本机的模拟模型。"""

from typing import Any

from chat_http import ask
from lesson_kit import start_mock_llm
from use_solution import round_tools


# region two-rounds
def two_rounds(base_url: str, question: str) -> None:
    messages: list[dict[str, Any]] = [{"role": "user", "content": question}]
    tools = round_tools.tool_definitions()
    for number in (1, 2):
        choice = ask(base_url, {"model": "mock", "messages": messages, "tools": tools})
        assistant = choice["message"]
        messages = round_tools.build_followup(messages, assistant, choice["finish_reason"])
        calls = len(round_tools.read_tool_calls(assistant))
        print(f"第 {number} 次请求：{calls} 个调用，历史里现在有 {len(messages)} 条消息")
        if calls == 0:
            print(f"最终回答：{assistant['content']}")
            return


# endregion two-rounds


if __name__ == "__main__":
    with start_mock_llm() as mock:
        two_rounds(mock.base_url, "[[scenario:weather-and-bill]] 查上海天气，并算 0.10 元 × 3。")
