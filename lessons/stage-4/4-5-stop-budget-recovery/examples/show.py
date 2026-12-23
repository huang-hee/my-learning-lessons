"""示例共用：打印一次运行的账本和结果。"""

from typing import Any

import use_solution  # noqa: F401
from agent import charged
from history import find_problem
from state import Run


# region show-ledger
def show_ledger(run: Run) -> None:
    for number, row in enumerate(run.ledger, 1):
        cost = f"占用 {charged(row)} 微元" if row.kind == "model" else ""
        usage = ""
        if row.kind == "model":
            usage = (
                f"输入 {row.usage.input_tokens} 输出 {row.usage.output_tokens}，"
                if row.usage
                else "没有上报用量，"
            )
        print(f"  {number}. {row.label} {row.status} {usage}{cost}".rstrip())
    total = sum(charged(row) for row in run.ledger)
    code = f"，错误码 {run.error.code}" if run.error else ""
    print(f"  停下的原因：{run.status}{code}，一共占用 {total} 微元")
    print(f"  历史：{find_problem(run.messages) or '合法'}")


# endregion show-ledger


def tool_call(name: str, arguments: str, reason: str = "tool_calls") -> Any:
    """手写一条带调用的回复，给不请求模型的示例用。"""
    call = {
        "id": "call_1",
        "type": "function",
        "function": {"name": name, "arguments": arguments},
    }
    message = {"role": "assistant", "content": None, "tool_calls": [call]}
    return {"message": message, "finish_reason": reason, "usage": None}


def answer(text: str) -> Any:
    message = {"role": "assistant", "content": text}
    return {"message": message, "finish_reason": "stop", "usage": None}
