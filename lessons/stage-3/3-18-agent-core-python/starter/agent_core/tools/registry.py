from typing import Any

from agent_core.tools.base import Tool
from agent_core.tools.calculator import Calculator
from agent_core.tools.save_note import SaveNote
from agent_core.tools.slow_task import SlowTask

# 各工具的参数类型不同，放进同一张表只能写 Tool[Any]；
# 取出来以后只用 Tool 基类的方法，不碰具体参数类型
TOOLS: dict[str, Tool[Any]] = {tool.name: tool for tool in (Calculator(), SaveNote(), SlowTask())}


def find_tool(name: str) -> Tool[Any] | None:
    return TOOLS.get(name)


def tool_definitions() -> list[dict[str, object]]:
    """请求模型时附带的工具说明。"""
    return [
        {
            "type": "function",
            "function": {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.parameters(),
            },
        }
        for tool in TOOLS.values()
    ]
