"""历史合法，但结果是空的：模型不知道工具查到了什么。请求本机的模拟模型。"""

import use_solution  # noqa: F401
from agent import run_agent
from chat import ChatMessage, Choice, chat_model
from history import print_history
from lesson_kit import start_mock_llm

PROMPT = "查上海天气。如果多云，算三件单价 0.10 元的商品要多少钱。[[scenario:weather-budget]]"

if __name__ == "__main__":
    with start_mock_llm() as mock:
        model = chat_model(mock.base_url)

        # region blank
        def forgetful(messages: list[ChatMessage]) -> Choice:
            """把每条工具结果换成空对象再发。配对没有坏，内容丢了。"""
            return model(
                [
                    {**message, "content": "{}"} if message["role"] == "tool" else message
                    for message in messages
                ]
            )

        # endregion blank

        result = run_agent(PROMPT, forgetful)
        print_history(result.messages, start=2)
        print(f"  status={result.status}")
