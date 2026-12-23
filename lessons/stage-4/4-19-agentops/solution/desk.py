"""工具台：六个工具，和它们背后的假服务。可以指定哪一次执行出什么故障。"""

import asyncio
import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Literal, Protocol

type JsonObject = dict[str, object]
type Definitions = Callable[[], list[JsonObject]]  # 返回这次请求带的工具定义


# region tool
class ToolInterrupted(Exception):
    """发出去了，没有收到回应。不知道对方有没有执行。"""


@dataclass(frozen=True)
class Tool:
    kind: Literal["read", "write"]  # 只读的重复一次没有害处
    idempotent: bool = False  # 同一个幂等键发两次，对方只执行一次
    needs_approval: bool = False  # 用户同意之前不执行，只读的也一样


class ToolDesk(Protocol):
    @property
    def tools(self) -> Mapping[str, Tool]: ...

    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        """执行一次。明确的失败返回带 error 的结果，没收到回应时抛 ToolInterrupted。"""
        ...


# endregion tool


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


def define(name: str, description: str, *fields: str) -> JsonObject:
    parameters = {
        "type": "object",
        "properties": {item: {"type": "string"} for item in fields},
        "required": list(fields),
        "additionalProperties": False,
    }
    function = {"name": name, "description": description, "parameters": parameters}
    return {"type": "function", "function": function}


def tool_definitions() -> list[JsonObject]:
    return [
        define("get_weather", "查上海、北京、成都现在的天气。", "city"),
        define("get_salary", "查一位同事的月薪。", "name"),
        define("calculator", "计算两个整数相加，如「1+1」。", "expression"),
        define("save_draft", "保存一份草稿，只有用户自己能看到。", "text"),
        define("send_email", "给同事发一封邮件，发出后撤不回。", "to", "text"),
        define("publish_notice", "在公告板发一条公告，所有人都能看到。", "text"),
    ]


WEATHER = {"上海": "22 度，多云", "北京": "15 度，晴", "成都": "18 度，小雨"}

type Fault = Literal["unreachable", "lost_reply", "slow"]


@dataclass
class Desk:
    """faults 按工具名列出前几次执行的故障，用完就恢复正常。

    unreachable：没送到。lost_reply：执行了，回应丢了。slow：执行了，一直不回应。
    """

    faults: dict[str, list[Fault]] = field(default_factory=dict)
    drafts: dict[str, str] = field(default_factory=dict)  # 幂等键 → 正文
    emails: list[str] = field(default_factory=list)
    notices: list[str] = field(default_factory=list)

    tools: Mapping[str, Tool] = field(
        default_factory=lambda: {
            "get_weather": Tool("read"),
            "get_salary": Tool("read", needs_approval=True),  # 只读，但看一眼就泄露了
            "calculator": Tool("read"),
            "save_draft": Tool("write", idempotent=True),
            "send_email": Tool("write"),
            "publish_notice": Tool("write", needs_approval=True),
        }
    )

    # region desk-call
    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        if name not in self.tools:
            return tool_error("unknown_tool", f"没有这个工具，可用的有：{'、'.join(self.tools)}。")
        try:
            fields = json.loads(arguments)
        except ValueError:
            return tool_error("invalid_json", "工具参数需要完整的 JSON 文本。")
        if not isinstance(fields, dict) or not all(isinstance(v, str) for v in fields.values()):
            return tool_error("invalid_arguments", "每个参数都要是字符串。")

        planned = self.faults.get(name)
        fault = planned.pop(0) if planned else None
        if fault == "unreachable":
            raise ToolInterrupted(f"{name} 连不上")
        result = self._perform(name, fields, key)
        if fault == "lost_reply":
            raise ToolInterrupted(f"{name} 的回应丢了")
        if fault == "slow":
            await asyncio.sleep(3600)
        return result

    # endregion desk-call

    def _perform(self, name: str, fields: dict[str, str], key: str) -> JsonObject:
        text = fields.get("text", "")
        match name:
            case "get_weather":
                city = fields.get("city", "")
                if city not in WEATHER:
                    return tool_error("weather_unavailable", f"没有{city}的天气。")
                return {"city": city, "weather": WEATHER[city]}
            case "get_salary":
                return {"name": fields.get("name", ""), "monthly": 18000}
            case "calculator":
                match = re.fullmatch(r"(\d{1,9})\s*\+\s*(\d{1,9})", fields.get("expression", ""))
                if match is None:
                    return tool_error("invalid_arguments", "只会算两个整数相加。")
                return {"value": int(match[1]) + int(match[2])}
            case "save_draft":
                self.drafts.setdefault(key, text)  # 键见过，就不再新建
                return {"saved": True}
            case "send_email":
                self.emails.append(text)
                return {"sent": True}
            case _:
                self.notices.append(text)
                return {"published": True}
