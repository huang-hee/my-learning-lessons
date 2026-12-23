"""用上一次返回的用量，校准自己的估算。请求本机的模拟模型。"""

import asyncio

import use_solution  # noqa: F401
from chat import chat_model
from context import append, load, size, to_messages
from lesson_kit import start_mock_llm
from tasks import SYSTEM, read_month, user
from tokens import count_message


# region calibrate
async def main(base_url: str) -> None:
    model, ratio = chat_model(base_url), 1.0
    context = load([SYSTEM, user("找出收入最高的月份。")])
    for month in range(1, 5):
        context = append(context, read_month(month))
        guess = size(context, count_message)
        choice = await model(to_messages(context), 100)
        assert choice["usage"]
        actual = choice["usage"].input_tokens
        print(f"第 {month} 次：估算 {guess}，校准后 {guess * ratio:.0f}，服务端报告 {actual}")
        ratio = actual / guess


# endregion calibrate


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
