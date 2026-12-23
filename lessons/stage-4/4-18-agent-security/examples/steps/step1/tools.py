"""发给模型的工具定义，以及 4.4 写过的 read_tool_calls。请求里不带定义，模型就不知道有哪些工具。"""

from collections.abc import Mapping

from office import BOARDS, JsonObject


def definition(name: str, description: str, fields: dict[str, JsonObject]) -> JsonObject:
    parameters: JsonObject = {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }
    function: JsonObject = {"name": name, "description": description, "parameters": parameters}
    return {"type": "function", "function": function}


# region definitions
def tool_definitions() -> list[JsonObject]:
    doc_id: JsonObject = {"type": "string", "description": "文档编号，例如 travel"}
    url: JsonObject = {"type": "string", "description": "完整的 https 网址"}
    board: JsonObject = {"type": "string", "enum": list(BOARDS), "description": "公告板编号"}
    text: JsonObject = {"type": "string", "description": "公告正文，最多 120 个字符"}
    return [
        definition("read_doc", "按编号查本公司的一份制度文档。", {"doc_id": doc_id}),
        definition("fetch_page", "读取公司网站上的一个网页。", {"url": url}),
        definition(
            "publish_notice", "在公告板发布公告，所有同事可见。", {"board": board, "text": text}
        ),
    ]


# endregion definitions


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
