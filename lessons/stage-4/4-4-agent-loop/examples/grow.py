"""从一次请求长成循环：同一个任务，看历史一步步变长。请求本机的模拟模型。"""

import use_solution  # noqa: F401  先让下面几行能找到参考答案
from agent import run_tools
from chat import ChatMessage, Model, chat_model
from history import print_history
from lesson_kit import start_mock_llm

PROMPT = "查上海天气。如果多云，算三件单价 0.10 元的商品要多少钱。[[scenario:weather-budget]]"


# region once
def once(model: Model) -> None:
    messages: list[ChatMessage] = [{"role": "user", "content": PROMPT}]
    choice = model(messages)
    messages.append(choice["message"])
    print_history(messages)
    print(f"  finish_reason={choice['finish_reason']}，天气还没有查")


# endregion once


# region twice
def twice(model: Model) -> None:
    messages: list[ChatMessage] = [{"role": "user", "content": PROMPT}]
    first = model(messages)["message"]
    messages.append(first)
    messages.extend(run_tools(first))
    choice = model(messages)
    messages.append(choice["message"])
    print_history(messages)
    print(f"  finish_reason={choice['finish_reason']}，账还没有算")


# endregion twice


# region loop
def loop(model: Model) -> None:
    messages: list[ChatMessage] = [{"role": "user", "content": PROMPT}]
    for step in range(1, 6):
        sent = len(messages)
        choice = model(messages)
        messages.append(choice["message"])
        if choice["finish_reason"] == "tool_calls":
            messages.extend(run_tools(choice["message"]))
        print(f"  第 {step} 次请求带了 {sent} 条消息，然后多了：")
        print_history(messages, start=sent)
        if choice["finish_reason"] == "stop":
            return


# endregion loop


if __name__ == "__main__":
    with start_mock_llm() as mock:
        ask = chat_model(mock.base_url)
        print("写法一：请求一次")
        once(ask)
        print("写法二：把结果送回去，再请求一次")
        twice(ask)
        print("写法三：循环，直到模型给出答复")
        loop(ask)
