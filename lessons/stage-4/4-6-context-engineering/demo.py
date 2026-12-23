"""长任务的上下文怎样变大，压缩之后还剩什么。检查参考答案或学习者写的代码。"""

import asyncio
import importlib
import json
import os
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

LESSON_DIR = Path(__file__).resolve().parent


def main() -> None:
    base_url = os.environ.get("LLM_BASE_URL", "")
    if os.environ.get("LESSON_MOCK_LLM") != "1" or urlsplit(base_url).hostname != "127.0.0.1":
        raise SystemExit("本示例只连接课程命令启动的本地模拟模型。请运行 pnpm lesson demo 4.6。")
    sys.path.insert(0, os.environ.get("LESSON_TARGET") or str(LESSON_DIR / "solution"))
    asyncio.run(play(base_url))


async def pretend_summary(material: str) -> str:
    """代替模型写摘要，让输出每次一样。"""
    found = re.findall(r"第 (\d+) 个月的月报。收入 (\d+) 万元|(\d+) 月 (\d+)", material)
    incomes = {int(a or c): int(b or d) for a, b, c, d in found}
    listed = "，".join(f"{month} 月 {income}" for month, income in sorted(incomes.items()))
    return f"目标：找出收入最高的月份。已读到的收入：{listed}。"


async def play(base_url: str) -> None:
    names = ("chat", "tools", "tokens", "context", "store", "compact", "history")
    chat, tools, tokens, context, store, compact, history = map(importlib.import_module, names)
    count, model = tokens.count_message, chat.chat_model(base_url)

    def read_month(month: int) -> list[Any]:
        function = {"name": "read_report", "arguments": json.dumps({"month": month})}
        call = {"id": f"call_{month}", "type": "function", "function": function}
        return [
            {"role": "assistant", "content": None, "tool_calls": [call]},
            {"role": "tool", "tool_call_id": f"call_{month}", "content": tools.read_report(month)},
        ]

    async def accepted(messages: list[Any]) -> str:
        try:
            await model(messages, 100)
        except chat.ModelError as error:
            return f"拒绝，{error}（{history.find_problem(messages[1:])}）"
        return "接受"

    system = {"role": "system", "content": "你是运营助手，用 read_report 读月报。"}
    question = {"role": "user", "content": "找出一年里收入最高的月份。"}
    full = context.Context(system, current=(question,))
    for month in range(1, 13):
        full = context.append(full, read_month(month))

    print("第 1 幕　读了 12 份月报，上下文里有什么")
    parts = compact.measure(full, count)
    total = context.size(full, count)
    for name, used in parts.items():
        if used:
            print(f"  {name}：{used}，占 {used / total:.0%}")

    print("第 2 幕　只留最后 5 条消息")
    print(f"  模型服务：{await accepted([system, *full.current[-5:]])}")

    print("第 3 幕　每读一份就检查一次，超过 2500 就压缩到 1500 以下")
    window = context.Window(limit=3000, trigger=2500, target=1500, summary=250, keep=3)
    kept, answers = context.Context(system, current=(question,)), set()
    for month in range(1, 13):
        kept = context.append(kept, read_month(month))
        kept = await compact.fit(kept, window, count, store.Store(), pretend_summary)
        answers.add(await accepted(context.to_messages(kept)))
    print(f"  {total} → {context.size(kept, count)}，模型服务：{'、'.join(sorted(answers))}")
    print(f"  摘要：{kept.summary}")


if __name__ == "__main__":
    main()
