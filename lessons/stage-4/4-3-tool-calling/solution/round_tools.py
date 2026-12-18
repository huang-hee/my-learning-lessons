"""一批 Chat Completions 函数调用的工具定义、执行和结果消息。"""

import json
import re

type JsonObject = dict[str, object]

# region price-rule
PRICE_PATTERN = r"^[0-9]{1,7}(\.[0-9]{1,2})?$"
MAX_QUANTITY = 9_999
# endregion price-rule


# region definitions
def tool_definitions() -> list[JsonObject]:
    return [
        {
            "type": "function",
            "function": {
                "name": "get_weather",
                "description": "查询本地演示天气。支持上海、北京、成都，数据为虚构样例。",
                "parameters": {
                    "type": "object",
                    "properties": {"city": {"type": "string", "minLength": 1, "maxLength": 20}},
                    "required": ["city"],
                    "additionalProperties": False,
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "calculate_bill",
                "description": "按人民币单价乘以数量。单价传十进制字符串，如 0.10。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "unit_price": {"type": "string", "pattern": PRICE_PATTERN},
                        "quantity": {"type": "integer", "minimum": 1, "maximum": MAX_QUANTITY},
                    },
                    "required": ["unit_price", "quantity"],
                    "additionalProperties": False,
                },
            },
        },
    ]


# endregion definitions


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


# region weather
WEATHER = {"上海": (22, "多云"), "北京": (15, "晴"), "成都": (18, "小雨")}


def get_weather(arguments: JsonObject) -> JsonObject:
    city = arguments.get("city")
    if (
        arguments.keys() != {"city"}
        or not isinstance(city, str)
        or not 1 <= len(city) <= 20
        or not city.strip()
    ):
        return tool_error("invalid_arguments", "天气工具需要一个非空的城市字符串 city。")
    sample = WEATHER.get(city)
    if sample is None:
        return tool_error("weather_unavailable", f"演示天气表里没有{city}。")
    temperature, condition = sample
    return {"city": city, "temperature_c": temperature, "condition": condition}


# endregion weather


# region bill
def calculate_bill(arguments: JsonObject) -> JsonObject:
    unit_price = arguments.get("unit_price")
    quantity = arguments.get("quantity")
    if (
        arguments.keys() != {"unit_price", "quantity"}
        or not isinstance(unit_price, str)
        or re.fullmatch(PRICE_PATTERN, unit_price) is None
        or type(quantity) is not int
        or not 1 <= quantity <= MAX_QUANTITY
    ):
        return tool_error(
            "invalid_arguments",
            "单价须为非负金额字符串，整数最多七位、小数最多两位；数量须为 1 到 9999 的整数。",
        )

    yuan, _, fraction = unit_price.partition(".")
    unit_cents = int(yuan) * 100 + int(fraction.ljust(2, "0"))
    total_yuan, total_cents = divmod(unit_cents * quantity, 100)
    return {"total": f"{total_yuan}.{total_cents:02d}", "currency": "CNY"}


# endregion bill


# region dispatch
TOOLS = {"get_weather": get_weather, "calculate_bill": calculate_bill}


def reject_constant(value: str) -> None:
    raise ValueError(f"{value} 不是 JSON 数字。")


def execute_tool(name: str, raw_arguments: str) -> JsonObject:
    tool = TOOLS.get(name)
    if tool is None:
        return tool_error("unknown_tool", "只支持 get_weather 和 calculate_bill。")
    try:
        arguments = json.loads(raw_arguments, parse_constant=reject_constant)
    except (ValueError, RecursionError):
        return tool_error("invalid_json", "工具参数需要完整的 JSON 文本。")
    if not isinstance(arguments, dict):
        return tool_error("invalid_arguments", "工具参数必须是 JSON 对象。")
    return tool(arguments)


# endregion dispatch


# region read-calls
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


# endregion read-calls


# region followup
def build_followup(history: list[JsonObject], assistant: JsonObject) -> list[JsonObject]:
    followup = [*history, assistant]
    for call_id, name, raw_arguments in read_tool_calls(assistant):
        result = execute_tool(name, raw_arguments)
        followup.append(
            {
                "role": "tool",
                "tool_call_id": call_id,
                "content": json.dumps(result, ensure_ascii=False),
            }
        )
    return followup


# endregion followup
