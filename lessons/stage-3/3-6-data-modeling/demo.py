"""用同一组输入演示参考答案或学习者的实现。"""

import importlib
import json
import sys
from pathlib import Path

from pydantic import BaseModel


def main() -> None:
    sys.path.insert(0, str(Path.cwd()))
    tools = importlib.import_module("tool_models")

    print("第 1 幕｜数字字符串和 JSON 数字")
    for raw in ('{"seconds":"12"}', '{"seconds":12.0}'):
        result = tools.parse_tool_call("slow_task", raw)
        display = result.model_dump() if isinstance(result, BaseModel) else result
        print(f"{raw} → {display}")

    print("\n第 2 幕｜一次列出笔记参数里的多个问题")
    print(tools.parse_tool_call("save_note", '{"title":7,"debug":true}'))

    print("\n第 3 幕｜发给模型的工具说明")
    definitions = tools.tool_definitions()
    if definitions:
        slow_task = next(
            (tool for tool in definitions if tool["function"]["name"] == "slow_task"), None
        )
        print(json.dumps(slow_task, ensure_ascii=False, indent=2))
    else:
        print("工具说明为空")

    print("\n第 4 幕｜两条调用日志各自记录错误")
    first = tools.ToolCallLog("slow_task")
    second = tools.ToolCallLog("save_note")
    first.errors.append("参数错误")
    print(f"第一条：{first.errors}；第二条：{second.errors}")


if __name__ == "__main__":
    main()
