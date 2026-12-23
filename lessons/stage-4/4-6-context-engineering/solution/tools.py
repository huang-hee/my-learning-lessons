"""两个只读工具：读一个月的月报，读已经移出上下文的原文。月报是固定的虚构数据。"""

import json
from collections.abc import Callable

type JsonObject = dict[str, object]
type Definitions = Callable[[], list[JsonObject]]  # 返回这次请求带的工具定义

PAGE = 600  # read_saved 每次最多读多少个字

NOTES = (
    "渠道方面，线上订单继续增长，线下门店与上月持平。",
    "客服共处理工单若干，多数在当天关闭，少数需要仓库配合。",
    "仓库完成一次例行盘点，差异在允许范围内，已经入账。",
    "市场活动按计划执行，素材沿用上一版，没有新增采购。",
    "系统在凌晨做过一次维护，没有影响白天的下单和支付。",
    "人员没有变动，新的排班表从下月第一天开始执行。",
)


def income_of(month: int) -> int:
    """这个月的收入，单位万元。"""
    return 300 + month * 37 % 90


def report_text(month: int) -> str:
    details = "".join(f"{index}. {note}" for index, note in enumerate(NOTES * 2, 1))
    return f"第 {month} 个月的月报。收入 {income_of(month)} 万元。明细：{details}"


def read_report(month: int) -> str:
    """返回放进工具结果的 JSON 文本。"""
    result = {"month": month, "report": report_text(month)}
    return json.dumps(result, ensure_ascii=False)


# region definitions
def tool_definitions() -> list[JsonObject]:
    return [
        define_tool("read_report", "读取一个月的月报全文。", {"month": "第几个月，从 1 开始"}),
        define_tool(
            "read_saved",
            "读取已经移出上下文的工具结果。工具结果里有 saved 时，把它的值作为 saved 传入。",
            {"saved": "编号", "start": "从第几个字开始读，第一次传 0"},
        ),
    ]


# endregion definitions


def define_tool(name: str, description: str, fields: dict[str, str]) -> JsonObject:
    properties = {
        field: {"type": "string" if field == "saved" else "integer", "description": text}
        for field, text in fields.items()
    }
    parameters = {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "strict": True,
            "parameters": parameters,
        },
    }
