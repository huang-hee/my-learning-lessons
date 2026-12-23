"""用同一套本地演示检查参考答案或学习者写的 Agent。"""

import importlib
import os
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

LESSON_DIR = Path(__file__).resolve().parent
PROMPT = "查上海天气。如果多云，算三件单价 0.10 元的商品要多少钱。"


def main() -> None:
    base_url = os.environ.get("LLM_BASE_URL", "")
    if os.environ.get("LESSON_MOCK_LLM") != "1" or urlsplit(base_url).hostname != "127.0.0.1":
        raise SystemExit("本示例只连接课程命令启动的本地模拟模型。请运行 pnpm lesson demo 4.4。")
    sys.path.insert(0, os.environ.get("LESSON_TARGET") or str(LESSON_DIR / "solution"))
    chat = importlib.import_module("chat")
    agent = importlib.import_module("agent")
    history = importlib.import_module("history")
    model = chat.chat_model(base_url)

    def show(title: str, prompt: str, **options: Any) -> Any:
        print(title)
        result = agent.run_agent(prompt, model, **options)
        history.print_history(result.messages, start=len(options.get("history", ())) or 1)
        code = getattr(result.error, "code", None)
        note = f"，错误码 {code}" if code else ""
        print(f"  结束：{result.status}，请求了 {result.steps} 次模型{note}\n")
        return result

    show("第 1 幕　天气结果决定要不要算账", f"{PROMPT}[[scenario:weather-budget]]")
    stopped = show("第 2 幕　只允许请求 1 次", f"{PROMPT}[[scenario:weather-budget]]", max_steps=1)
    show(
        "第 3 幕　带着第 2 幕的历史接着问",
        "再查一次，账也一起算。[[scenario:weather-and-bill]]",
        history=stopped.messages,
    )
    show("第 4 幕　模型服务报错", "查上海天气。[[scenario:server-error]]")


if __name__ == "__main__":
    main()
