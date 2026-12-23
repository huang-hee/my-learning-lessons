"""一次非流式的 Chat Completions 请求。循环只认 Model 这个函数类型，不关心它怎样连接。"""

import json
from collections.abc import Callable
from http.client import HTTPException
from typing import Literal, NotRequired, TypedDict, cast
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from tools import JsonObject, tool_definitions


class FunctionCall(TypedDict):
    name: str
    arguments: str


class ToolCall(TypedDict):
    id: str
    type: Literal["function"]
    function: FunctionCall


# region message
class ChatMessage(TypedDict):
    role: Literal["system", "user", "assistant", "tool"]
    content: str | None
    tool_calls: NotRequired[list[ToolCall]]
    tool_call_id: NotRequired[str]
    refusal: NotRequired[str | None]


class Choice(TypedDict):
    message: ChatMessage
    finish_reason: str


type Model = Callable[[list[ChatMessage]], Choice]
# endregion message


# region model-error
class ModelError(Exception):
    """预料之中的模型请求失败：连不上、超时、限流、服务端报错。"""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        status: int | None = None,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status = status
        self.retry_after = retry_after


# endregion model-error


def explain_http_error(error: HTTPError) -> ModelError:
    with error:
        error.read()  # 原文可能带着账号信息，只留状态码
    try:
        retry_after = float(error.headers.get("Retry-After", ""))
    except ValueError:
        retry_after = None
    code = "llm_rate_limited" if error.code == 429 else "llm_error"
    return ModelError(
        code, f"模型服务返回 HTTP {error.code}", status=error.code, retry_after=retry_after
    )


# region chat-model
def chat_model(
    base_url: str,
    *,
    model: str = "mock",
    api_key: str | None = None,
    tool_choice: str = "auto",
    timeout: float = 30,
    extra_body: JsonObject | None = None,
    definitions: Callable[[], list[JsonObject]] | None = None,
) -> Model:
    """返回一个函数：收下消息历史，发一次请求，交回第一项回复。

    definitions 给出这次请求带哪些工具，不传就是 tools.py 里的两个。
    """
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    # 本机的模拟模型不需要密钥，也不走系统代理
    opener = build_opener() if api_key else build_opener(ProxyHandler({}))

    def ask(messages: list[ChatMessage]) -> Choice:
        body = {
            "model": model,
            "messages": messages,
            "tools": (definitions or tool_definitions)(),
            "tool_choice": tool_choice,
            **(extra_body or {}),
        }
        request = Request(
            f"{base_url.rstrip('/')}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers=headers,
        )
        try:
            with opener.open(request, timeout=timeout) as response:
                return cast(Choice, json.load(response)["choices"][0])
        except HTTPError as error:
            raise explain_http_error(error) from error
        except (OSError, HTTPException, ValueError) as error:
            # 连接阶段的超时被 urllib 包在 reason 里，等回复时的超时直接抛出
            if isinstance(getattr(error, "reason", error), TimeoutError):
                raise ModelError("llm_timeout", f"{timeout:g} 秒内没有收到完整回复") from error
            raise ModelError("llm_error", "没能收到完整的回复") from error

    return ask


# endregion chat-model
