import json
from collections.abc import Iterator, Sequence
from typing import cast
from urllib.request import ProxyHandler, Request, build_opener

from lesson_kit import MockLlm
from llm_types import Chunk, Message


# region request
def make_body(
    messages: Sequence[Message],
    *,
    include_usage: bool,
    temperature: float,
    reserved_output: int,
) -> dict[str, object]:
    return {
        "model": "mock",
        "messages": list(messages),
        "stream": True,
        "stream_options": {"include_usage": include_usage},
        "temperature": temperature,
        "max_completion_tokens": reserved_output,
    }


# endregion request


def stream_reply(mock: MockLlm, body: dict[str, object]) -> Iterator[Chunk]:
    """只读仓库 mock 发来的单行 data 事件。"""
    request = Request(
        f"{mock.base_url}/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    opener = build_opener(ProxyHandler({}))
    with opener.open(request, timeout=5) as response:
        for line in response:
            if not line.startswith(b"data: "):
                continue
            payload = line.removeprefix(b"data: ").strip()
            if payload == b"[DONE]":
                return
            yield cast(Chunk, json.loads(payload))
    raise ConnectionError("模拟模型的流在 [DONE] 之前结束")
