import json
from collections.abc import AsyncIterator, Callable

import httpx
import pytest

from agent_core.config import LlmConfig
from agent_core.llm.accumulator import ModelReply
from agent_core.llm.chat_client import ChatClient, ModelError, ReplyPart, TextDelta

CONFIG = LlmConfig(base_url="http://llm.test/v1", api_key="", model="mock", timeout_ms=1000)
TEXT = {"choices": [{"index": 0, "delta": {"content": "你好"}}]}
LONG = {"choices": [{"index": 0, "delta": {"content": "x" * 900_000}}]}


def sse(*items: object) -> bytes:
    lines = (item if isinstance(item, str) else json.dumps(item) for item in items)
    return b"".join(f"data: {line}\n\n".encode() for line in lines)


def streamed(content: bytes | AsyncIterator[bytes]) -> httpx.Response:
    return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=content)


def client(handler: Callable[[httpx.Request], httpx.Response]) -> ChatClient:
    return ChatClient(httpx.AsyncClient(transport=httpx.MockTransport(handler)), CONFIG)


async def collect(chat: ChatClient) -> list[ReplyPart]:
    return [part async for part in chat.stream([{"role": "user", "content": "hi"}], [])]


async def test_text_then_reply_and_request_shape() -> None:
    seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return streamed(sse(TEXT, {"choices": []}, "[DONE]"))

    parts = await collect(client(handler))
    assert parts == [TextDelta("你好"), ModelReply(content="你好")]
    assert seen[0]["stream"] is True
    assert seen[0]["stream_options"] == {"include_usage": True}


@pytest.mark.parametrize(
    ("response", "code", "details"),
    [
        (httpx.Response(429, headers={"Retry-After": "1"}), "llm_rate_limited", {"retry_after": 1}),
        (httpx.Response(429, headers={"Retry-After": "soon"}), "llm_rate_limited", None),
        (httpx.Response(500), "llm_error", None),
        (streamed(sse(TEXT)), "llm_stream_interrupted", None),
        (streamed(b"data: {bad\n\n"), "llm_error", None),
        (streamed(sse(TEXT, {"error": {"message": "overloaded"}}, "[DONE]")), "llm_error", None),
        (streamed(sse([], "[DONE]")), "llm_error", None),
        (streamed(sse({"choices": {}}, "[DONE]")), "llm_error", None),
        (streamed(b"data: " + b"x" * (1024 * 1024 + 1)), "llm_error", None),
        (streamed(sse(*[LONG] * 5, "[DONE]")), "llm_error", None),
        (httpx.Response(200, html="<html></html>"), "llm_error", None),
    ],
)
async def test_model_errors(response: httpx.Response, code: str, details: object) -> None:
    with pytest.raises(ModelError) as caught:
        await collect(client(lambda _: response))
    assert (caught.value.code, caught.value.details) == (code, details)


async def test_connect_error_is_llm_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    with pytest.raises(ModelError) as caught:
        await collect(client(handler))
    assert caught.value.code == "llm_error"


async def test_connection_cut_after_headers_is_stream_interrupted() -> None:
    async def body() -> AsyncIterator[bytes]:
        yield sse(TEXT)
        raise httpx.ReadError("connection reset")

    with pytest.raises(ModelError) as caught:
        await collect(client(lambda _: streamed(body())))
    assert caught.value.code == "llm_stream_interrupted"


async def test_consumer_errors_are_not_model_errors() -> None:
    """调用方处理文字时出的错（如写库失败）原样传出，不被归为模型的错误。"""
    failure = RuntimeError("database is locked")
    chat = client(lambda _: streamed(sse(TEXT, "[DONE]")))
    with pytest.raises(RuntimeError) as caught:
        async for _ in chat.stream([], []):
            raise failure
    assert caught.value is failure


async def test_length_limit_marks_reply_truncated() -> None:
    last = {"choices": [{"index": 0, "delta": {}, "finish_reason": "length"}]}
    parts = await collect(client(lambda _: streamed(sse(TEXT, last, "[DONE]"))))
    assert parts[-1] == ModelReply(content="你好", truncated=True)


async def test_trailing_half_character_is_also_a_text_part() -> None:
    """末尾的半个表情等不到另一半：补上的 U+FFFD 也要作为一段文字产出，和完整回复一致。"""
    half = {"choices": [{"index": 0, "delta": {"content": "a\ud83d"}}]}
    parts = await collect(client(lambda _: streamed(sse(half, "[DONE]"))))
    assert parts == [TextDelta("a"), TextDelta("\ufffd"), ModelReply(content="a\ufffd")]
