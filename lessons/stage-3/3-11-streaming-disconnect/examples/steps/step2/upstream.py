"""本课模型适配器，只读取模拟模型返回的文本分片。"""

import json
from collections.abc import AsyncGenerator
from contextlib import aclosing
from typing import cast

import anyio
import httpx


class ModelStreamError(Exception):
    """上游返回了无法读完的事件流。"""


# region connect
async def open_model(client: httpx.AsyncClient, question: str) -> httpx.Response:
    request = client.build_request(
        "POST",
        "chat/completions",
        json={
            "model": "mock",
            "stream": True,
            "messages": [{"role": "user", "content": question}],
        },
    )
    response = await client.send(request, stream=True)
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError:
        with anyio.CancelScope(shield=True):
            await response.aclose()
        raise
    return response


# endregion connect


async def sse_lines(response: httpx.Response) -> AsyncGenerator[str, None]:
    pending = ""
    after_cr = False
    async for chunk in response.aiter_text():
        if after_cr:
            chunk = chunk.removeprefix("\n")
        after_cr = chunk.endswith("\r")
        # 只把 CRLF、CR、LF 当作行结束，保留 JSON 中的 Unicode 字符。
        complete = (pending + chunk).replace("\r\n", "\n").replace("\r", "\n").split("\n")
        *ready, pending = complete
        for line in ready:
            yield line


async def sse_data(response: httpx.Response) -> AsyncGenerator[str, None]:
    data: list[str] = []
    async with aclosing(sse_lines(response)) as lines:
        async for line in lines:
            if line.startswith("data:"):
                data.append(line[5:].removeprefix(" "))
            elif line == "" and data:
                yield "\n".join(data)
                data.clear()


# region chunks
async def model_text(response: httpx.Response) -> AsyncGenerator[str, None]:
    async with aclosing(sse_data(response)) as packets:
        async for payload in packets:
            if payload == "[DONE]":
                return
            try:
                packet = cast(dict[str, object], json.loads(payload))
                choices = cast(list[dict[str, object]], packet["choices"])
                delta = cast(dict[str, object], choices[0]["delta"]) if choices else {}
                content = delta.get("content")
            except (ValueError, KeyError, TypeError, AttributeError) as error:
                raise ModelStreamError("模型事件格式不正确") from error
            if isinstance(content, str) and content:
                yield content
    raise ModelStreamError("模型响应缺少 [DONE]")


# endregion chunks
