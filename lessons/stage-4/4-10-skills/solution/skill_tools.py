"""写工具用的三个小函数：定义、报错、读参数。做法和 4.3、4.4 一样。"""

import json

type JsonObject = dict[str, object]


# region tools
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


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


def read_fields(arguments: str, *names: str) -> dict[str, str]:
    """把参数原文读成字典。字段不多不少，都是字符串，否则抛 ValueError。"""
    try:
        fields = json.loads(arguments)
    except (ValueError, RecursionError) as error:
        raise ValueError("工具参数需要完整的 JSON 文本") from error
    if not isinstance(fields, dict) or fields.keys() != set(names):
        raise ValueError(f"参数要有这几个字段，不能多也不能少：{'、'.join(names)}")
    if not all(isinstance(value, str) for value in fields.values()):
        raise ValueError("每个参数都要是字符串")
    return fields


# endregion tools
