"""模型一直要求同样的调用：步数上限能停下它，但上限之前的钱已经花了。请求本机的模拟模型。"""

import use_solution  # noqa: F401
from agent import run_agent
from chat import chat_model
from history import print_history
from lesson_kit import start_mock_llm

if __name__ == "__main__":
    with start_mock_llm() as mock:
        for limit in (5, 50):
            result = run_agent(
                "算一下 [[scenario:tool-loop]]", chat_model(mock.base_url), max_steps=limit
            )
            # 第 n 次请求带着 2n 条：系统提示、问题，加上之前每一步的调用和结果
            total = sum(2 * step for step in range(1, result.steps + 1))
            print(f"max_steps={limit} status={result.status} 请求 {result.steps} 次")
            print(f"  每次都要带上全部历史，加起来发送了 {total} 条消息")
        print("最后几条消息：")
        print_history(result.messages, start=len(result.messages) - 4)
