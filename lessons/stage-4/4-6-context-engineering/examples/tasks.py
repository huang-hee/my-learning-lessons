"""示例共用：手写的一批消息，和代替模型写摘要的函数。"""

import re

import use_solution  # noqa: F401
from chat import ChatMessage
from tools import read_report

SYSTEM: ChatMessage = {
    "role": "system",
    "content": "你是运营助手。用 read_report 读月报，只根据月报回答，收入的单位是万元。",
}


def user(text: str) -> ChatMessage:
    return {"role": "user", "content": text}


def reply(text: str) -> ChatMessage:
    return {"role": "assistant", "content": text}


def read_month(month: int) -> list[ChatMessage]:
    """一组往返：模型要求读一个月的月报，程序交回结果。"""
    return [
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": f"call_{month}",
                    "type": "function",
                    "function": {"name": "read_report", "arguments": f'{{"month":{month}}}'},
                }
            ],
        },
        {"role": "tool", "tool_call_id": f"call_{month}", "content": read_report(month)},
    ]


# region pretend
async def pretend_summary(material: str) -> str:
    """代替模型写摘要，这样示例的输出每次都一样。真实的摘要由模型写，可能漏掉或写错。"""
    found = re.findall(r"第 (\d+) 个月的月报。收入 (\d+) 万元|(\d+) 月 (\d+)", material)
    incomes = {int(a or c): int(b or d) for a, b, c, d in found}
    listed = "，".join(f"{month} 月 {income}" for month, income in sorted(incomes.items()))
    return f"目标：找出收入最高的月份。已读到的收入（万元）：{listed}。"


# endregion pretend
