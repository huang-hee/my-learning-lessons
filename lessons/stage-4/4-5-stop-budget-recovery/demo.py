"""四幕失控的情形，看循环怎样停下、账本记了什么。检查参考答案或学习者写的代码。"""

import asyncio
import importlib
import os
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

LESSON_DIR = Path(__file__).resolve().parent


def main() -> None:
    base_url = os.environ.get("LLM_BASE_URL", "")
    if os.environ.get("LESSON_MOCK_LLM") != "1" or urlsplit(base_url).hostname != "127.0.0.1":
        raise SystemExit("本示例只连接课程命令启动的本地模拟模型。请运行 pnpm lesson demo 4.5。")
    sys.path.insert(0, os.environ.get("LESSON_TARGET") or str(LESSON_DIR / "solution"))
    chat, desk, state, agent = map(importlib.import_module, ("chat", "desk", "state", "agent"))

    # region act
    def act(title: str, scenario: str, **limits: Any) -> None:
        print(title)
        run = state.start_run(f"请完成任务 [[scenario:{scenario}]]")
        model = chat.chat_model(base_url)
        asyncio.run(agent.run_agent(run, model, desk.Desk(), state.Limits(**limits)))
        show(run)

    # endregion act

    def show(run: Any) -> None:
        for number, row in enumerate(run.ledger, 1):
            money = ""
            if row.kind == "model":
                usage = "没有上报用量"
                if row.usage:
                    usage = f"输入 {row.usage.input_tokens} 输出 {row.usage.output_tokens}"
                money = f"（{usage}，占用 {agent.charged(row)} 微元）"
            print(f"  {number}. {row.label} {row.status}{money}")
        code = f"，错误码 {run.error.code}" if run.error else ""
        print(f"  停下的原因：{run.status}{code}\n")

    act("第 1 幕　模型一直要求同样的计算", "tool-loop")
    act("第 2 幕　被限流，服务端要求等 1 秒", "rate-limit", retries=1)
    act("第 3 幕　模型一直不回复，总时限 0.5 秒", "hang", seconds=0.5)
    act("第 4 幕　服务端报错，重试之后还是报错", "server-error", retries=1)


if __name__ == "__main__":
    main()
