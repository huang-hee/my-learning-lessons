"""换一套工具：定义从 definitions 传给模型，执行从 execute 传给循环。请求本机的模拟模型。"""

import json

import use_solution  # noqa: F401
from agent import run_agent
from chat import chat_model
from history import print_history
from lesson_kit import start_mock_llm
from tools import JsonObject, define_tool, tool_error

NOTES = {"发版步骤": "先跑测试，再打标签。"}


# region own-tools
def note_definitions() -> list[JsonObject]:
    title = {"type": "string", "description": "笔记的标题"}
    return [define_tool("read_note", "按标题读一篇笔记。", {"title": title})]


def execute_note(name: str, arguments: str) -> JsonObject:
    try:
        title = json.loads(arguments)["title"]
    except (ValueError, KeyError, TypeError):
        return tool_error("invalid_arguments", "需要 title。")
    if name != "read_note" or title not in NOTES:
        return tool_error("not_found", "没有这篇笔记。")
    return {"title": title, "text": NOTES[title]}


def ask_notes(base_url: str, prompt: str) -> None:
    model = chat_model(base_url, definitions=note_definitions)
    result = run_agent(prompt, model, execute=execute_note)
    print(result.status)
    print_history(result.messages, start=2)


# endregion own-tools


if __name__ == "__main__":
    wanted = '{"name":"read_note","arguments":{"title":"发版步骤"}}'
    with start_mock_llm() as mock:
        ask_notes(mock.base_url, f"怎么发版？[[scenario:call-tool]] {wanted}")
