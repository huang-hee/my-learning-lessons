"""本地模拟模型的非流式 Chat Completions 客户端。"""

import json
from collections.abc import Callable
from typing import Literal, NotRequired, TypedDict, cast
from urllib.request import ProxyHandler, Request, build_opener

from tools import tool_definitions


class FunctionCall(TypedDict):
    name: NotRequired[str]
    arguments: str


class ToolCall(TypedDict):
    id: str
    type: Literal["function"]
    function: FunctionCall


# region message
class ChatMessage(TypedDict):
    role: Literal["user", "assistant", "tool"]
    content: str | None
    tool_calls: NotRequired[list[ToolCall]]
    tool_call_id: NotRequired[str]


class Choice(TypedDict):
    message: ChatMessage
    finish_reason: str


type Model = Callable[[list[ChatMessage]], Choice]
# endregion message


class Completion(TypedDict):
    choices: list[Choice]


# region request
def mock_model(base_url: str) -> Model:
    """给 Agent 一个接受消息历史、返回一次模型回复的函数。"""
    opener = build_opener(ProxyHandler({}))

    def request_model(messages: list[ChatMessage]) -> Choice:
        body = {
            "model": "mock",
            "messages": messages,
            "tools": tool_definitions(),
            "stream": False,
        }
        request = Request(
            f"{base_url}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with opener.open(request, timeout=5) as response:
            completion = cast(Completion, json.load(response))
        return completion["choices"][0]

    return request_model


# endregion request
