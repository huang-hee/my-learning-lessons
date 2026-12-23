"""代替模型做选择。它只看这次请求里真正带了什么，再请模拟模型服务照着发出来。

模拟服务只认场景标记，不理解文字。这里用几条固定的规则补上「选 Skill、照正文做」这一半，
每次选择都写成一条场景标记，加在发出去的副本后面。历史合不合法仍由模拟服务检查。
"""

import json
import re
from collections.abc import Callable, Sequence
from typing import Any

type Message = Any


# region decide
def decide(messages: Sequence[Message], tools: Sequence[Any]) -> dict[str, Any] | str:
    """返回要调用的工具，或者要说的一句话。"""
    seen = "\n".join(message.get("content") or "" for message in messages[1:]).replace("\\n", "\n")
    question = next(m["content"] for m in reversed(messages) if m["role"] == "user")
    question = question.rsplit("</skill_content>", 1)[-1]
    loaded = re.search(r'"instructions": |<skill_content', seen)

    if "住宿" in question:
        return "政策里没有写住宿标准，请问行政。" if loaded else "住宿一般每天 400 元左右。"
    if terms := dict(re.findall(r"- (T\d) (.+)", seen)):
        code = "T1" if "不包餐" in question else "T2"
        return f"{terms.get(code, '没有找到条款')}（{code}，references/travel-policy.md）"
    if loaded and "主办方" not in question:
        return "主办方包不包餐？"
    if loaded:
        file = re.search(r"references/([\w-]+\.md)", seen)
        name = re.search(r'"skill": "([\w-]+)"|<skill_content name="([\w-]+)"', seen)
        if file and name:
            arguments = {"name": name[1] or name[2], "file": file[1]}
            return {"name": "read_reference", "arguments": arguments}
        return "操作说明里没有写要看哪份资料。"
    catalog = tools[0]["function"]["description"] if tools else ""
    skill = re.search(r"- ([\w-]+)：.*(?:差旅|出差)", catalog)
    if skill and "出差" in question:
        return {"name": "activate_skill", "arguments": {"name": skill[1]}}
    return "餐费一般每天 100 元左右。"


# endregion decide


def scenario(choice: dict[str, Any] | str) -> str:
    name, value = ("structured-output", {"value": choice})
    if isinstance(choice, dict):
        name, value = "call-tool", choice
    return f"[[scenario:{name}]] {json.dumps(value, ensure_ascii=False)}"


def stand_in(ask: Callable[..., Any], definitions: Callable[[], Any]) -> Callable[..., Any]:
    """包在同步的 Model 外面。"""

    def reply(messages: list[Message]) -> Any:
        order = {"role": "user", "content": scenario(decide(messages, definitions()))}
        return renumber(ask([*messages, order]), messages)

    return reply


def renumber(choice: Any, messages: Sequence[Message]) -> Any:
    """模拟服务每次都从 1 开始编号，换成不重复的，看历史时好认。"""
    for call in choice["message"].get("tool_calls") or []:
        call["id"] = f"call_{sum(message['role'] == 'assistant' for message in messages) + 1}"
    return choice
