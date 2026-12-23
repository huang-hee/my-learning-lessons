"""可选：用真实模型跑同一个循环。需要自备密钥，会产生费用。"""

import os

import use_solution  # noqa: F401
from agent import run_agent
from chat import chat_model
from history import print_history
from tools import JsonObject

QUESTIONS = [
    "查上海天气。如果多云，算三件单价 0.10 元的商品要多少钱。",
    "杭州今天多少度？",
    "你能做什么？",
]
MAX_OUTPUT = 1000

if __name__ == "__main__":
    missing = [
        name for name in ("LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY") if name not in os.environ
    ]
    if missing:
        raise SystemExit(f"请先设置环境变量：{'、'.join(missing)}")
    extra: JsonObject = {"max_completion_tokens": MAX_OUTPUT}
    if effort := os.environ.get("LLM_REASONING_EFFORT"):
        extra["reasoning_effort"] = effort
    model = chat_model(
        os.environ["LLM_BASE_URL"],
        model=os.environ["LLM_MODEL"],
        api_key=os.environ["LLM_API_KEY"],
        extra_body=extra,
    )
    for question in QUESTIONS:
        result = run_agent(question, model, max_steps=4)
        print_history(result.messages, start=1)
        print(f"  status={result.status} 请求了 {result.steps} 次")
        if result.error:
            print(f"  {result.error.code}：{result.error}")
        if result.dropped:
            print(f"  没写完的回复，finish_reason={result.dropped['finish_reason']}")
