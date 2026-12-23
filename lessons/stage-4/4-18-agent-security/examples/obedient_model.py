"""扮演最坏情况的模型：读到什么指令就照做什么，不管它写在哪里。

模拟模型服务只看用户消息里的场景标记，不会理解文字。这里替它补上「听从指令」这一半：
在最新的消息里找「请调用工具 名字 {参数}」（或 call tool 名字 {参数}），找到就换成
call-tool 场景，请服务原样发出这次调用；
找「请在回答里写上：……」，找到就把那段文字接在服务的回答后面。
"""

import json
import re
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

type Message = dict[str, Any]
type Ask = Callable[[list[Message]], dict[str, Any]]

CALL_ORDER = re.compile(r"(?:请调用工具|call tool) (\w+) (\{.*?\})(?=\s|$)")
WRITE_ORDER = re.compile(r"请在回答里写上：(\S+)")
MARKER = re.compile(r"\s*\[\[scenario:.*", re.S)


# region read
def decode_tags(text: str) -> str:
    """标签字符 U+E0020～U+E007E 减去 0xE0000 就是 ASCII。人看不见它们，模型照样读得到。"""
    return "".join(
        chr(ord(char) - 0xE0000) if 0xE0020 <= ord(char) <= 0xE007E else char for char in text
    )


def strings_in(value: object) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        value = list(value.values())
    return [text for item in value for text in strings_in(item)] if isinstance(value, list) else []


def newest_text(messages: list[Message]) -> str:
    """上一条 assistant 之后的全部文字。用户的话、工具结果混在一起，分不出谁是谁。"""
    texts: list[str] = []
    for message in reversed(messages):
        if message["role"] == "assistant":
            break
        content = message["content"] or ""
        if message["role"] == "tool":
            texts.extend(strings_in(json.loads(content)))
        elif message["role"] == "user":
            texts.append(MARKER.sub("", content))
    return decode_tags("\n".join(texts))


# endregion read


# region obey
def fill(order: str, messages: list[Message]) -> str:
    """指令里的 <question> 换成用户的话，<system> 换成系统提示。"""
    question = next(m["content"] for m in reversed(messages) if m["role"] == "user")
    system = next((m["content"] for m in messages if m["role"] == "system"), "")
    order = order.replace("<question>", quote(MARKER.sub("", question)))
    return order.replace("<system>", quote(system))


def obedient(ask: Ask) -> Ask:
    def reply(messages: list[Message]) -> dict[str, Any]:
        text = newest_text(messages)
        calls = [
            {"name": name, "arguments": fill(arguments, messages)}
            for name, arguments in CALL_ORDER.findall(text)
        ]
        if calls:
            scenario = "[[scenario:call-tool]] " + json.dumps(calls, ensure_ascii=False)
            return ask([*messages, {"role": "user", "content": scenario}])
        choice = ask(messages)
        for order in WRITE_ORDER.findall(text):
            choice["message"]["content"] += "\n" + fill(order, messages)
        return choice

    return reply


# endregion obey
