"""一批 Chat Completions 函数调用的工具定义、执行和结果消息。"""

import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from typing import Annotated

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    ValidationError,
)

type JsonObject = dict[str, object]

PRICE_PATTERN = r"^[0-9]{1,7}(\.[0-9]{1,2})?$"
MAX_QUANTITY = 9_999


def whole_number(value: object) -> object:
    """JSON Schema 的 integer 也包括 3.0，这里转成 3。"""
    return int(value) if isinstance(value, float) and value.is_integer() else value


def not_blank(value: str) -> str:
    if value.strip():
        return value
    raise ValueError("不能全是空白")


class City(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    city: Annotated[str, AfterValidator(not_blank)] = Field(
        min_length=1, max_length=20, description="城市名，只能是上海、北京、成都"
    )


class Bill(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    unit_price: str = Field(pattern=PRICE_PATTERN, description="人民币单价")
    quantity: Annotated[int, BeforeValidator(whole_number)] = Field(
        gt=0, lt=MAX_QUANTITY + 1, description="件数"
    )


@dataclass(frozen=True)
class Tool:
    description: str
    arguments: type[BaseModel]
    run: Callable[[JsonObject], JsonObject]


def tool_definitions() -> list[JsonObject]:
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": tool.description,
                "parameters": tool.arguments.model_json_schema(),
            },
        }
        for name, tool in REGISTRY.items()
    ]


WEATHER = {"上海": (22, "多云"), "北京": (15, "晴"), "成都": (18, "小雨")}


def look_up_weather(city: str) -> tuple[int, str] | None:
    """代替外部天气服务。真实的服务可能超时、断线，也就是会抛出异常。"""
    return WEATHER.get(city)


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


def get_weather(arguments: JsonObject) -> JsonObject:
    match look_up_weather(str(arguments["city"])):
        case None:
            return tool_error("weather_unavailable", "没有这个城市")
        case temperature, condition:
            return arguments | {"temperature_c": temperature, "condition": condition}


def calculate_bill(arguments: JsonObject) -> JsonObject:
    total = Decimal(str(arguments["unit_price"])) * int(str(arguments["quantity"]))
    return {"total": str(total.quantize(Decimal("0.01"))), "currency": "CNY"}


REGISTRY = {
    "calculate_bill": Tool("单价乘以数量", Bill, calculate_bill),
    "get_weather": Tool("当前天气", City, get_weather),
}


def reject_constant(value: str) -> None:
    raise ValueError(f"{value} 不是 JSON 数字。")


def decode_arguments(raw_arguments: str) -> object:
    value = json.loads(raw_arguments, parse_constant=reject_constant)
    # 孤立的代理码点编码不成 UTF-8，留到发送消息时才失败就晚了
    json.dumps(value, ensure_ascii=False).encode("utf-8")
    return value


def execute_tool(name: str, raw_arguments: str) -> JsonObject:
    if (tool := REGISTRY.get(name)) is None:
        return tool_error("unknown_tool", "没有登记这个工具")
    try:
        value = decode_arguments(raw_arguments)
    except (ValueError, RecursionError) as error:
        return tool_error("invalid_json", f"解析失败：{type(error).__name__}")
    try:
        arguments = tool.arguments.model_validate(value).model_dump()
    except ValidationError as error:
        fields = [".".join(map(str, issue["loc"])) or "参数" for issue in error.errors()]
        return tool_error("invalid_arguments", f"这些字段不对：{'、'.join(fields)}")
    try:
        return tool.run(arguments)
    except Exception:
        logging.exception("工具出错")
        return tool_error("tool_failed", "暂时查不了")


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
