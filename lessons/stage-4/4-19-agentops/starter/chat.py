"""4.5 的模型客户端，用量里多了命中缓存的部分。只连本机的模拟模型。"""

import asyncio
import json
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from typing import Any, Literal, NotRequired, TypedDict, cast
from urllib.parse import urlsplit

from desk import Definitions, JsonObject, tool_definitions


class FunctionCall(TypedDict):
    name: str
    arguments: str


class ToolCall(TypedDict):
    id: str
    type: Literal["function"]
    function: FunctionCall


class ChatMessage(TypedDict):
    role: Literal["system", "user", "assistant", "tool"]
    content: str | None
    tool_calls: NotRequired[list[ToolCall]]
    tool_call_id: NotRequired[str]
    refusal: NotRequired[str | None]


# region model
@dataclass(frozen=True)
class Usage:
    input_tokens: int
    output_tokens: int
    cached_tokens: int = 0  # 从缓存读的输入，已经包含在 input_tokens 里
    cache_write_tokens: int = 0  # 写进缓存的输入，同样包含在里面


class Choice(TypedDict):
    message: ChatMessage
    finish_reason: str
    usage: Usage | None  # None 表示服务端没有上报，不等于 0


# 参数是消息历史和这次输出的上限
type Model = Callable[[list[ChatMessage], int], Awaitable[Choice]]
# endregion model


# region model-error
class ModelError(Exception):
    """预料之中的模型请求失败。status 为 None 表示没有收到任何响应。"""

    def __init__(
        self,
        code: str,
        message: str = "",
        *,
        status: int | None = None,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message or code)
        self.code = code
        self.status = status
        self.retry_after = retry_after


# endregion model-error


# region translate
# 同样是 429，这些要人去充值或调整额度，等多久都不会好
QUOTA_CODES = {
    "insufficient_quota",
    "credit_balance_exhausted",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
    "enforced_spend_limit_reached",  # Anthropic，写在 error.details.error_code 里
}


def translate(status: int, headers: Mapping[str, str], body: bytes) -> ModelError:
    """把 HTTP 错误翻译成 ModelError。报错原文可能带着账号信息，不往外传。"""
    try:
        detail = json.loads(body)["error"]
        details = detail.get("details") or {}
        reasons = {detail.get("type"), detail.get("code"), details.get("error_code")}
    except (ValueError, KeyError, TypeError, AttributeError):
        reasons = set()
    code = "llm_error"
    if status == 429:
        code = "llm_quota_exhausted" if reasons & QUOTA_CODES else "llm_rate_limited"
    try:
        retry_after = float(headers.get("retry-after", ""))
    except ValueError:
        retry_after = None
    return ModelError(code, f"HTTP {status}", status=status, retry_after=retry_after)


# endregion translate


async def post(url: str, body: JsonObject) -> tuple[int, dict[str, str], bytes]:
    """发一次 HTTP/1.0 请求。被取消时关掉连接。"""
    address = urlsplit(url)
    if address.hostname != "127.0.0.1" or address.port is None:
        raise ValueError("这个客户端只连本机的模拟模型")
    data = json.dumps(body).encode("utf-8")
    reader, writer = await asyncio.open_connection(address.hostname, address.port)
    try:
        head = (
            f"POST {address.path} HTTP/1.0\r\nHost: {address.netloc}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {len(data)}\r\n\r\n"
        )
        writer.write(head.encode("ascii") + data)
        await writer.drain()
        first, *lines = (await reader.readuntil(b"\r\n\r\n")).decode("latin-1").splitlines()
        pairs = (line.split(":", 1) for line in lines if ":" in line)
        headers = {name.strip().lower(): value.strip() for name, value in pairs}
        return int(first.split()[1]), headers, await reader.read()
    finally:
        writer.close()


def chat_model(
    base_url: str, *, request_seconds: float = 30, definitions: Definitions | None = None
) -> Model:
    """返回一个异步函数：发一次请求，交回一条回复。request_seconds 是单次请求的时限。

    definitions 换掉默认的工具定义，要和传给 run_agent 的一样。
    """

    async def ask(messages: list[ChatMessage], max_output: int) -> Choice:
        body: JsonObject = {
            "model": "mock",
            "messages": messages,
            "tools": (definitions or tool_definitions)(),
            "max_completion_tokens": max_output,
        }
        limit = asyncio.timeout(request_seconds)
        try:
            async with limit:
                status, headers, raw = await post(f"{base_url}/chat/completions", body)
        except TimeoutError as error:
            if not limit.expired():
                raise
            raise ModelError("llm_timeout", f"{request_seconds:g} 秒内没有收到回复") from error
        except (OSError, asyncio.IncompleteReadError) as error:
            raise ModelError("llm_error", "连接断开，没有收到回复") from error
        if status != 200:
            raise translate(status, headers, raw)
        try:
            reply = json.loads(raw)
        except ValueError as error:
            raise ModelError("llm_error", "回复没有传完") from error
        return {
            "message": cast(ChatMessage, reply["choices"][0]["message"]),
            "finish_reason": reply["choices"][0]["finish_reason"],
            "usage": read_usage(reply.get("usage")),
        }

    return ask


# region read-usage
def read_usage(usage: dict[str, Any] | None) -> Usage | None:
    """读缓存的数量没给就当作 0。写缓存的数量各家放的位置不同，接真实服务时在这里补上。"""
    if usage is None:
        return None
    details = usage.get("prompt_tokens_details") or {}
    cached = details.get("cached_tokens") or 0
    return Usage(usage["prompt_tokens"], usage["completion_tokens"], cached)


# endregion read-usage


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


type Verdict = Literal["completed", "tools", "refused", "incomplete"]


def judge_reply(choice: Choice) -> Verdict:
    """4.4 写过的判断：这条回复接下来该怎么办。"""
    message, reason = choice["message"], choice["finish_reason"]
    if message.get("refusal") or reason == "content_filter":
        return "refused"
    if reason not in ("stop", "tool_calls"):
        return "incomplete"
    try:
        calls = read_tool_calls(message)
    except ValueError:
        return "incomplete"
    if calls:
        return "tools"
    if reason == "stop" and (message.get("content") or "").strip():
        return "completed"
    return "incomplete"
