"""步数用完了怎样收尾：不许再调用工具，让模型用已有的结果作答。请求本机的模拟模型。"""

import use_solution  # noqa: F401
from agent import RunResult, judge_reply, run_agent
from chat import Model, ModelError, chat_model
from lesson_kit import start_mock_llm

PROMPT = "查上海天气。如果多云，算三件单价 0.10 元的商品要多少钱。[[scenario:weather-budget]]"


# region wrap-up
def wrap_up(result: RunResult, model_without_tools: Model) -> str:
    """任务没做完时，给用户一个交代。模型说不出来，就用固定的话。"""
    if result.status == "step_limit":
        try:
            choice = model_without_tools(result.messages)
        except ModelError:
            choice = None
        if choice and judge_reply(choice) == "completed":
            return f"（没有做完，以下是已经查到的）{choice['message']['content']}"
    done = sum(message["role"] == "tool" for message in result.messages)
    return f"任务没有做完，已经执行了 {done} 次工具调用。可以缩小范围再试。"


# endregion wrap-up


if __name__ == "__main__":
    with start_mock_llm() as mock:
        for steps in (2, 1):
            stopped = run_agent(PROMPT, chat_model(mock.base_url), max_steps=steps)
            answer = wrap_up(stopped, chat_model(mock.base_url, tool_choice="none"))
            print(f"max_steps={steps} status={stopped.status}")
            print(f"  {answer}")
