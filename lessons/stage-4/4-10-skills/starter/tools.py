"""4.3 写过的两个工具：定义、校验、执行，以及读出一批调用。只用标准库，行为和错误码不变。"""

import json
import logging
import re
from collections.abc import Callable, Mapping

type JsonObject = dict[str, object]
type Execute = Callable[[str, str], JsonObject]  # 收下工具名和参数原文，返回结果，不抛异常

logger = logging.getLogger(__name__)

PRICE_PATTERN = r"^[0-9]{1,7}(\.[0-9]{1,2})?$"
MAX_QUANTITY = 9_999


def define_tool(name: str, description: str, properties: JsonObject) -> JsonObject:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "strict": True,
            "parameters": {
                "type": "object",
                "properties": properties,
                "required": list(properties),
                "additionalProperties": False,
            },
        },
    }


def tool_definitions() -> list[JsonObject]:
    return [
        define_tool(
            "get_weather",
            "查询一个城市当前的气温（摄氏度）和天气。只支持上海、北京、成都，不能查预报和历史。"
            "用户问到多个城市时，每个城市调用一次。",
            {
                "city": {
                    "type": "string",
                    "description": "城市的中文名，不带「市」字，例如「上海」。",
                    "minLength": 1,
                    "maxLength": 20,
                }
            },
        ),
        define_tool(
            "calculate_bill",
            "用单价乘以数量，返回人民币总额，精确到分。涉及金额时一律用它计算，不要心算。"
            "不处理折扣、运费和外币。",
            {
                "unit_price": {
                    "type": "string",
                    "description": "单价，单位是人民币元，写成十进制字符串，例如「0.10」。",
                    "pattern": PRICE_PATTERN,
                },
                "quantity": {
                    "type": "integer",
                    "description": "数量，1 到 9999 的整数。",
                    "minimum": 1,
                    "maximum": MAX_QUANTITY,
                },
            },
        ),
    ]


WEATHER = {"上海": (22, "多云"), "北京": (15, "晴"), "成都": (18, "小雨")}


def look_up_weather(city: str) -> tuple[int, str] | None:
    """代替外部天气服务。真实的服务可能超时、断线，也就是会抛出异常。"""
    return WEATHER.get(city)


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


def get_weather(arguments: JsonObject) -> JsonObject:
    city = arguments.get("city")
    if (
        arguments.keys() != {"city"}
        or not isinstance(city, str)
        or not city.strip()
        or len(city) > 20
    ):
        return tool_error("invalid_arguments", "只需要 city：1 到 20 个字的城市名。")
    sample = look_up_weather(city)
    if sample is None:
        return tool_error("weather_unavailable", f"没有{city}的天气，只支持上海、北京、成都。")
    temperature, condition = sample
    return {"city": city, "temperature_c": temperature, "condition": condition}


def calculate_bill(arguments: JsonObject) -> JsonObject:
    unit_price, quantity = arguments.get("unit_price"), arguments.get("quantity")
    if (
        arguments.keys() != {"unit_price", "quantity"}
        or not isinstance(unit_price, str)
        or re.fullmatch(PRICE_PATTERN, unit_price) is None
        or type(quantity) is not int
        or not 1 <= quantity <= MAX_QUANTITY
    ):
        return tool_error(
            "invalid_arguments",
            "需要 unit_price（如「0.10」，最多两位小数）和 quantity（1 到 9999 的整数）。",
        )
    yuan, _, fraction = unit_price.partition(".")
    unit_cents = int(yuan) * 100 + int(fraction.ljust(2, "0"))
    total_yuan, total_cents = divmod(unit_cents * quantity, 100)
    return {"total": f"{total_yuan}.{total_cents:02d}", "currency": "CNY"}


TOOLS = {"get_weather": get_weather, "calculate_bill": calculate_bill}


def reject_constant(value: str) -> None:
    raise ValueError(f"{value} 不是 JSON 数字。")


def execute_tool(name: str, raw_arguments: str) -> JsonObject:
    """执行一次调用。任何失败都变成一条结果，不抛异常。"""
    tool = TOOLS.get(name)
    if tool is None:
        return tool_error("unknown_tool", f"没有这个工具，可用的有：{'、'.join(TOOLS)}。")
    try:
        arguments = json.loads(raw_arguments, parse_constant=reject_constant)
        # 孤立的代理码点编码不成 UTF-8，留到发送消息时才失败就晚了
        json.dumps(arguments, ensure_ascii=False).encode("utf-8")
    except (ValueError, RecursionError):
        return tool_error("invalid_json", "工具参数需要完整的 JSON 文本。")
    if not isinstance(arguments, dict):
        return tool_error("invalid_arguments", "工具参数必须是 JSON 对象。")
    try:
        return tool(arguments)
    except Exception:
        logger.exception("工具执行失败 name=%s", name)
        return tool_error("tool_failed", "工具暂时不可用，请稍后再试，或告诉用户查不到。")


# region read-calls
def read_tool_calls(assistant: Mapping[str, object]) -> list[tuple[str, str, str]]:
    """把一批调用读成 (id, 工具名, 参数原文)。ID 缺失或重复时没法对应结果，抛 ValueError。"""
    calls = assistant.get("tool_calls") or []
    if not isinstance(calls, list):
        raise ValueError("tool_calls 必须是一个数组。")

    parsed: list[tuple[str, str, str]] = []
    ids: set[str] = set()
    for call in calls:
        if not isinstance(call, dict) or not isinstance(function := call.get("function"), dict):
            raise ValueError("只接收 function 类型的工具调用。")
        call_id, name, arguments = call.get("id"), function.get("name"), function.get("arguments")
        if not isinstance(call_id, str) or not call_id.strip() or call_id in ids:
            raise ValueError("每次工具调用需要一个非空且不重复的 id。")
        if not isinstance(name, str) or not isinstance(arguments, str):
            raise ValueError("工具名称和原始参数都需要是字符串。")
        ids.add(call_id)
        parsed.append((call_id, name, arguments))
    return parsed


# endregion read-calls
