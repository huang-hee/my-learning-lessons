import asyncio
import sys
from contextlib import aclosing
from importlib import import_module
from pathlib import Path

import httpx
from lesson_kit import MockLlm, await_within, start_mock_llm

from local_http import count_active, first_event, frames, serve, wait_inactive

CHAT = "/v1/chat"


async def show_output(client: httpx.AsyncClient) -> None:
    print("① 第一片到达后逐片显示")
    async with client.stream("POST", CHAT, json={"question": "你好"}) as response:
        kind = response.headers.get("content-type", "")
        print(f"HTTP {response.status_code} · {kind}")
        if kind.startswith("text/event-stream"):
            async for frame in frames(response):
                if frame.event != "comment":
                    print(frame.event, frame.data)
        else:
            await response.aread()
            print("等整段生成后才收到", response.json()["text"])


async def show_errors(client: httpx.AsyncClient) -> None:
    print("\n② 响应头前后，上游出错")
    response = await client.post(CHAT, json={"question": "[[scenario:server-error]]"})
    print("响应头前", response.status_code, response.json())
    try:
        async with (
            client.stream("POST", CHAT, json={"question": "[[scenario:stream-cut]]"}) as stream,
            aclosing(frames(stream)) as messages,
        ):
            print("开始响应", stream.status_code)
            event = await first_event(messages, "error")
            print("响应头后", event.data if event else "没有 error 事件")
    except httpx.RemoteProtocolError:
        print("下游连接也被异常中断")


async def show_disconnect(client: httpx.AsyncClient, model: MockLlm) -> None:
    print("\n③ 客户端收一片就断开")
    marker = "演示断开 [[scenario:slow]]"
    async with (
        client.stream("POST", CHAT, json={"question": marker}) as response,
        aclosing(frames(response)) as messages,
    ):
        first = await first_event(messages, "delta")
        if first is None:
            print("没有收到流式文本")
            return
        print("收到", first.data)
        print("断开前模型请求数", await count_active(client, model.url, marker))
    await await_within(
        wait_inactive(client, model.url, marker), seconds=10, note="等待此次模型请求退出"
    )
    print("断开后模型请求数", await count_active(client, model.url, marker))


async def run(model: MockLlm) -> None:
    sys.path.insert(0, str(Path.cwd()))
    gateway = import_module("chat_app")
    stopping = asyncio.Event()
    app = gateway.create_app(model.base_url, stopping=stopping)
    server = gateway.ChatServer(app, stopping)
    async with (
        serve(server) as url,
        httpx.AsyncClient(base_url=url, trust_env=False, timeout=10) as client,
    ):
        await show_output(client)
        await show_errors(client)
        await show_disconnect(client, model)


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(run(mock))
