"""用同一套本地演示检查参考答案或学习者写的 Agent。"""

from __future__ import annotations

import importlib
import os
import sys
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

if TYPE_CHECKING:
    from agent import RunResult
    from chat import ChatMessage, Choice, Model


PROMPT = "查上海天气。如果多云，计算三件单价 0.10 元商品的合计。[[scenario:weather-budget]]"


def show(run: RunResult) -> None:
    step = 0
    for message in run.messages:
        if message["role"] == "assistant":
            step += 1
            for call in message.get("tool_calls", []):
                print(f"  第 {step} 步提出调用 {call['function'].get('name')}（{call['id']}）")
            if message["content"]:
                print(f"  第 {step} 步回复 {message['content']}")
        elif message["role"] == "tool":
            print(f"    {message['tool_call_id']} → {message['content']}")
    print(f"  终态 {run.status}，模型请求 {run.steps} 次")


def main() -> None:
    base_url = os.environ.get("LLM_BASE_URL", "")
    if os.environ.get("LESSON_MOCK_LLM") != "1" or urlsplit(base_url).hostname != "127.0.0.1":
        raise SystemExit("请去掉自设的 LLM_BASE_URL，再运行 pnpm lesson demo 4.4。")
    sys.path.insert(0, str(Path.cwd()))
    chat = importlib.import_module("chat")
    agent = importlib.import_module("agent")
    model: Model = chat.mock_model(base_url)

    # region omit-observation
    def without_observations(messages: list[ChatMessage]) -> Choice:
        return model([message for message in messages if message["role"] != "tool"])

    # endregion omit-observation

    print("第 1 幕｜天气结果决定下一次调用")
    show(agent.run_agent(PROMPT, model))
    print("\n第 2 幕｜模拟漏发工具结果")
    show(agent.run_agent(PROMPT, without_observations))
    print("\n第 3 幕｜只允许发一次模型请求")
    show(agent.run_agent(PROMPT, model, max_steps=1))


if __name__ == "__main__":
    main()
