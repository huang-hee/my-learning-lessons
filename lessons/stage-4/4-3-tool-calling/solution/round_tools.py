"""一批 Chat Completions 函数调用的工具定义、执行和结果消息。"""

import json
import logging
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, ValidationError

type JsonObject = dict[str, object]

# region price-rule
PRICE_PATTERN = r"^[0-9]{1,7}(\.[0-9]{1,2})?$"
MAX_QUANTITY = 9_999
# endregion price-rule


# region arguments
class ToolArguments(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)


class WeatherArguments(ToolArguments):
    city: Annotated[
        str,
        Field(
            min_length=1,
            max_length=20,
            pattern=r"\S",
            description="城市的中文名，不带「市」字，例如「上海」。",
        ),
    ]


class BillArguments(ToolArguments):
    unit_price: Annotated[
        str,
        Field(
            pattern=PRICE_PATTERN,
            description="单价，单位是人民币元，写成十进制字符串，例如「0.10」。不带货币符号。",
        ),
    ]
    quantity: Annotated[int, Field(ge=1, le=MAX_QUANTITY, description="数量，1 到 9999 的整数。")]


# endregion arguments


# region definitions
def define_tool(name: str, description: str, arguments: type[ToolArguments]) -> JsonObject:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "strict": True,
            "parameters": arguments.model_json_schema(),
        },
    }


def tool_definitions() -> list[JsonObject]:
    return [
        define_tool(
            "get_weather",
            "查询一个城市当前的气温（摄氏度）和天气。只支持上海、北京、成都，不能查预报和历史。"
            "用户问到多个城市时，每个城市调用一次。",
            WeatherArguments,
        ),
        define_tool(
            "calculate_bill",
            "用单价乘以数量，返回人民币总额，精确到分。涉及金额时一律用它计算，不要心算。"
            "不处理折扣、运费和外币。",
            BillArguments,
        ),
    ]


# endregion definitions


# region table
WEATHER = {"上海": (22, "多云"), "北京": (15, "晴"), "成都": (18, "小雨")}


def look_up_weather(city: str) -> tuple[int, str] | None:
    """代替外部天气服务。真实的服务可能超时、断线，也就是会抛出异常。"""
    return WEATHER.get(city)


# endregion table


# region tool-error
def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


# endregion tool-error


# region weather
def get_weather(arguments: JsonObject) -> JsonObject:
    city = WeatherArguments.model_validate(arguments).city
    sample = look_up_weather(city)
    if sample is None:
        return tool_error("weather_unavailable", f"没有{city}的天气，只支持上海、北京、成都。")
    temperature, condition = sample
    return {"city": city, "temperature_c": temperature, "condition": condition}


# endregion weather


# region bill
def calculate_bill(arguments: JsonObject) -> JsonObject:
    bill = BillArguments.model_validate(arguments)
    yuan, _, fraction = bill.unit_price.partition(".")
    unit_cents = int(yuan) * 100 + int(fraction.ljust(2, "0"))
    total_yuan, total_cents = divmod(unit_cents * bill.quantity, 100)
    return {"total": f"{total_yuan}.{total_cents:02d}", "currency": "CNY"}


# endregion bill


# region decode
def reject_constant(value: str) -> None:
    raise ValueError(f"{value} 不是 JSON 数字。")


def decode_arguments(raw_arguments: str) -> object:
    value = json.loads(raw_arguments, parse_constant=reject_constant)
    # 孤立的代理码点编码不成 UTF-8，留到发送消息时才失败就晚了
    json.dumps(value, ensure_ascii=False).encode("utf-8")
    return value


# endregion decode


# region dispatch
logger = logging.getLogger(__name__)

TOOLS = {"get_weather": get_weather, "calculate_bill": calculate_bill}


def explain_fields(error: ValidationError) -> str:
    return "；".join(
        f"{'.'.join(map(str, issue['loc']))}：{issue['msg']}"
        for issue in error.errors(include_url=False, include_input=False)
    )


def execute_tool(name: str, raw_arguments: str) -> JsonObject:
    tool = TOOLS.get(name)
    if tool is None:
        return tool_error("unknown_tool", f"没有这个工具，可用的有：{'、'.join(TOOLS)}。")
    try:
        arguments = decode_arguments(raw_arguments)
    except (ValueError, RecursionError):
        return tool_error("invalid_json", "工具参数需要完整的 JSON 文本。")
    if not isinstance(arguments, dict):
        return tool_error("invalid_arguments", "工具参数必须是 JSON 对象。")
    try:
        return tool(arguments)
    except ValidationError as error:
        return tool_error("invalid_arguments", explain_fields(error))
    except Exception:
        logger.exception("工具执行失败 name=%s", name)
        return tool_error("tool_failed", "工具暂时不可用，请稍后再试，或告诉用户查不到。")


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


# region incomplete
class IncompleteReply(RuntimeError):
    """回复没有正常结束。里面的调用可能缺参数，也可能少了几个，都不能执行。"""


# endregion incomplete


# region followup
def build_followup(
    history: list[JsonObject], assistant: JsonObject, finish_reason: str
) -> list[JsonObject]:
    if finish_reason not in ("stop", "tool_calls"):
        raise IncompleteReply(f"finish_reason 是 {finish_reason}，没有执行任何工具。")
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
