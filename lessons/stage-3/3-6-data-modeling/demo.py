"""用同一组输入演示参考答案或学习者的实现。"""

import importlib
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

from pydantic import BaseModel

SESSION_ID = UUID("0b8f6f0e-6c0f-4a53-9d5e-1a2b3c4d5e6f")


def main() -> None:
    sys.path.insert(0, str(Path.cwd()))
    tools = importlib.import_module("tool_models")
    chat = importlib.import_module("chat_models")
    records = importlib.import_module("records")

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

    print("\n第 5 幕｜聊天请求体里的错误在哪")
    calls = [{"id": "call_1", "name": "weather", "arguments": "{}"}, {"id": "call_2"}]
    body = {
        "sessionId": str(SESSION_ID),
        "maxSteps": "3",
        "messages": [{"role": "assistant", "content": "", "toolCalls": calls}],
    }
    result = chat.parse_chat_request(json.dumps(body))
    for line in result if isinstance(result, list) else [f"通过了校验：{result}"]:
        print(line)

    print("\n第 6 幕｜数据库的一行变成响应体")
    row = records.SessionRow(
        id=SESSION_ID,
        owner_id="user_7",
        title="周报",
        status=records.SessionStatus.ACTIVE,
        created_at=datetime(2026, 3, 5, 8, tzinfo=UTC),
    )
    try:
        print(json.dumps(chat.session_body(row), ensure_ascii=False))
    except TypeError as error:
        print("TypeError:", error)


if __name__ == "__main__":
    main()
