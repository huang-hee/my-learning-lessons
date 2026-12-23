"""一批 Chat Completions 函数调用的工具定义、执行和结果消息。"""

import json
import logging
import re
from decimal import Decimal

type JsonObject = dict[str, object]

PRICE_PATTERN = r"^[0-9]{1,7}(\.[0-9]{1,2})?$"
MAX_QUANTITY = 9_999


def tool_definitions() -> list[JsonObject]:
    city = {"type": "string", "minLength": 1, "maxLength": 20, "description": "上海、北京或成都"}
    price = {"type": "string", "pattern": PRICE_PATTERN, "description": "单价（元），如 0.10"}
    quantity = {
        "type": "integer",
        "minimum": 1,
        "maximum": MAX_QUANTITY,
        "description": "买几件",
    }
    fields: dict[str, tuple[str, JsonObject]] = {
        "get_weather": ("查询城市现在的天气", {"city": city}),
        "calculate_bill": ("计算人民币总额", {"unit_price": price, "quantity": quantity}),
    }
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": {
                    "type": "object",
                    "properties": properties,
                    "required": list(properties),
                    "additionalProperties": False,
                },
            },
        }
        for name, (description, properties) in fields.items()
    ]


WEATHER = {"上海": (22, "多云"), "北京": (15, "晴"), "成都": (18, "小雨")}


def look_up_weather(city: str) -> tuple[int, str] | None:
    """代替外部天气服务。真实的服务可能超时、断线，也就是会抛出异常。"""
    return WEATHER.get(city)


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


class BadArguments(ValueError):
    """参数不符合约定。"""


def check_keys(arguments: JsonObject, *names: str) -> None:
    for name in names:
        if name not in arguments:
            raise BadArguments(f"缺少 {name}")
    extra = arguments.keys() - set(names)
    if extra:
        raise BadArguments(f"多了 {'、'.join(sorted(extra))}")


def get_weather(arguments: JsonObject) -> JsonObject:
    check_keys(arguments, "city")
    city = arguments["city"]
    if not isinstance(city, str) or not city.strip() or len(city) > 20:
        raise BadArguments("city 应为 1 到 20 个字的城市名")
    found = look_up_weather(city)
    if not found:
        return tool_error("weather_unavailable", f"没有{city}的数据")
    return dict(zip(("city", "temperature_c", "condition"), (city, *found), strict=True))


def calculate_bill(arguments: JsonObject) -> JsonObject:
    check_keys(arguments, "unit_price", "quantity")
    unit_price, quantity = arguments["unit_price"], arguments["quantity"]
    if not isinstance(unit_price, str) or not re.fullmatch(PRICE_PATTERN, unit_price):
        raise BadArguments("unit_price 应为最多两位小数的金额字符串")
    if type(quantity) is not int or not 1 <= quantity <= MAX_QUANTITY:
        raise BadArguments(f"quantity 应为 1 到 {MAX_QUANTITY} 的整数")
    return {"total": f"{Decimal(unit_price) * quantity:.2f}", "currency": "CNY"}


def reject_constant(value: str) -> None:
    raise ValueError(value)


def execute_tool(name: str, raw_arguments: str) -> JsonObject:
    tools = {"get_weather": get_weather, "calculate_bill": calculate_bill}
    if name not in tools:
        return tool_error("unknown_tool", f"{name} 不存在")
    try:
        arguments = json.loads(raw_arguments, parse_constant=reject_constant)
    except Exception:
        return tool_error("invalid_json", "参数不是完整的 JSON")
    if type(arguments) is not dict:
        return tool_error("invalid_arguments", "参数应为对象")
    try:
        return tools[name](arguments)
    except BadArguments as error:
        return tool_error("invalid_arguments", str(error))
    except Exception as error:
        logging.error("%s 失败：%r", name, error)
        return tool_error("tool_failed", "工具出错了")


def read_tool_calls(assistant: JsonObject) -> list[tuple[str, str, str]]:
    """先读完整批调用，再让执行端决定怎样处理。"""
    if assistant.get("role") != "assistant":
        raise ValueError("工具调用需要来自 assistant 消息。")
    calls = assistant.get("tool_calls")
    if calls is None:
        return []
    if not isinstance(calls, list):
        raise ValueError("tool_calls 必须是一个数组。")

    parsed: list[tuple[str, str, str]] = []
    ids: set[str] = set()
    for call in calls:
        if not isinstance(call, dict) or call.get("type") != "function":
            raise ValueError("示例只接收 function 类型的工具调用。")
        call_id = call.get("id")
        function = call.get("function")
        if not isinstance(call_id, str) or not call_id.strip() or call_id in ids:
            raise ValueError("每次工具调用需要一个非空且不重复的 id。")
        if not isinstance(function, dict):
            raise ValueError("工具调用缺少 function 对象。")
        name, arguments = function.get("name"), function.get("arguments")
        if not isinstance(name, str) or not isinstance(arguments, str):
            raise ValueError("工具名称和原始参数都需要是字符串。")
        ids.add(call_id)
        parsed.append((call_id, name, arguments))
    return parsed


class IncompleteReply(RuntimeError):
    """回复没有正常结束。里面的调用可能缺参数，也可能少了几个，都不能执行。"""


def build_followup(
    history: list[JsonObject], assistant: JsonObject, finish_reason: str
) -> list[JsonObject]:
    if finish_reason not in {"stop", "tool_calls"}:
        raise IncompleteReply(finish_reason)
    # 默认的 ensure_ascii 会把孤立的代理码点转义成 ASCII，消息总能编码
    return [
        *history,
        assistant,
        *(
            {"role": "tool", "content": json.dumps(execute_tool(n, a)), "tool_call_id": i}
            for i, n, a in read_tool_calls(assistant)
        ),
    ]
