"""发请求前检查工具清单：名字、说明，以及严格模式下的 Schema。规则取自两家文档，只列常碰到的。"""

import re
from typing import Any

from use_solution import round_tools

# region rules
NAME_RULES = {"OpenAI": r"[A-Za-z0-9_-]{1,64}", "Anthropic": r"[A-Za-z0-9_-]{1,128}"}


def problems(function: dict[str, Any]) -> list[str]:
    name, schema = function["name"], function["parameters"]
    found = [
        f"{vendor} 不接受名字 {name[:30]}（{len(name)} 个字符）"
        for vendor, rule in NAME_RULES.items()
        if re.fullmatch(rule, name) is None
    ]
    if len(function.get("description", "")) < 20:
        found.append("说明太短，看不出何时用、何时不用")
    fields = schema.get("properties", {})
    found += [f"参数 {key} 没有说明" for key, field in fields.items() if "description" not in field]
    if schema.get("additionalProperties") is not False or set(schema.get("required", [])) != {
        *fields
    }:
        found.append("不满足 OpenAI 严格模式：禁止多余字段，所有字段必填")
    ranged = [key for key, field in fields.items() if {"minimum", "maximum"} & field.keys()]
    if ranged:
        found.append(f"Anthropic 严格模式不接受 {'、'.join(ranged)} 的 minimum、maximum")
    lengths = [key for key, field in fields.items() if {"minLength", "maxLength"} & field.keys()]
    if lengths:
        found.append(f"Anthropic 严格模式不检查 {'、'.join(lengths)} 的 minLength、maxLength")
    return found


# endregion rules


# region samples
VAGUE = {
    "name": "weather.query",
    "description": "天气工具",
    "parameters": {"type": "object", "properties": {"q": {"type": "string"}}},
}
LONG_NAME = "mcp__travel_assistant_production__query_current_weather_by_city_name"
LONG = {**VAGUE, "name": LONG_NAME}
# endregion samples


if __name__ == "__main__":
    lesson = [tool["function"] for tool in round_tools.tool_definitions()]
    for function in (VAGUE, LONG, *lesson):
        print(function["name"])
        for problem in problems(function) or ["没有发现问题"]:
            print(f"  {problem}")
