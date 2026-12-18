import asyncio
import json
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from types import ModuleType
from urllib.request import parse_http_list

import anyio
import httpx
import pytest
from lesson_kit import MockLlm, assert_equal, await_within, explain
from starlette.types import Message, Scope

from local_http import Frame, count_active, first_event, frames, serve, wait_inactive

CHAT = "/v1/chat"
FIRST_SLOW = "流式输出"
LONG_TEXT = (
    "流式输出把一次完整的回复拆成许多小片段，按生成顺序依次发送给客户端。"
    "客户端每收到一片就追加到界面上，用户不必等整段内容生成完毕就能开始阅读。"
    "这种方式缩短了首字等待时间，也带来了新的问题：连接可能中途断开，片段可能切在任意位置，"
    "界面要处理停止、重试和错误提示。客户端还应当按收到的顺序拼接片段，并在流结束时核对完整内容。"
    "本段文字用于演示普通的流式回复，每次发送四个字符。"
)
ERROR = {"code": "upstream_error", "message": "模型响应失败"}


def bounded[Result](run: Callable[[], Awaitable[Result]]) -> Result:
    async def check() -> Result:
        return await await_within(run(), seconds=8, note="本地流式接口需要在限定时间内完成")

    return asyncio.run(check())


@asynccontextmanager
async def live(
    gateway: ModuleType,
    *,
    base_url: str = "http://model.invalid/v1",
    transport: httpx.AsyncBaseTransport | None = None,
) -> AsyncIterator[tuple[httpx.AsyncClient, Callable[[], None]]]:
    stopping = asyncio.Event()
    app = gateway.create_app(
        base_url, stopping=stopping, heartbeat_seconds=0.06, model_transport=transport
    )
    server = gateway.ChatServer(app, stopping)

    def stop() -> None:
        server.should_exit = True

    async with (
        serve(server) as url,
        httpx.AsyncClient(base_url=url, trust_env=False, timeout=2) as client,
    ):
        yield client, stop


def test_headers(gateway: ModuleType, model: MockLlm) -> None:
    """响应声明 SSE 且告诉代理不要缓冲"""

    async def check() -> None:
        async with (
            live(gateway, base_url=model.base_url) as (client, _),
            client.stream("POST", CHAT, json={"question": "响应头"}) as response,
        ):
            headers = response.headers
            assert_equal(
                "请求成功时应立即发送 SSE 响应的状态与类型",
                expected=(200, "text/event-stream"),
                actual=(
                    response.status_code,
                    headers.get("content-type", "").split(";", 1)[0].strip().lower(),
                ),
            )
            cache_control = headers.get("cache-control", "")
            if "no-cache" not in {token.lower() for token in parse_http_list(cache_control)}:
                pytest.fail(
                    explain(
                        "缓存指令应要求复用前先验证",
                        expected="Cache-Control 包含 no-cache",
                        actual=repr(cache_control),
                    )
                )
            assert_equal(
                "响应头应关闭反向代理缓冲",
                expected="no",
                actual=headers.get("x-accel-buffering"),
            )

    bounded(check)


def test_first_delta(gateway: ModuleType, model: MockLlm) -> None:
    """模型第一片文本生成后立即送给客户端"""

    async def check() -> None:
        marker = "实时分片 [[scenario:slow]]"
        async with (
            live(gateway, base_url=model.base_url) as (client, _),
            client.stream("POST", CHAT, json={"question": marker}) as response,
        ):
            first = await await_within(
                first_event(response, "delta"),
                seconds=1.8,
                note="等待第一片 delta，勿等待模型全部生成",
            )
            assert_equal(
                "第一片应原样成为独立的 delta 事件",
                expected=Frame("delta", {"text": FIRST_SLOW}),
                actual=first,
            )
            assert_equal(
                "第一片到达时，上游的响应还没有结束",
                expected=1,
                actual=await count_active(client, model.url, marker),
            )

    bounded(check)


def test_disconnect(gateway: ModuleType, model: MockLlm) -> None:
    """客户端断开后关闭仍在生成的上游连接"""

    async def check() -> None:
        marker = "实际断开 [[scenario:slow]]"
        async with live(gateway, base_url=model.base_url) as (client, _):
            async with client.stream("POST", CHAT, json={"question": marker}) as response:
                first = await first_event(response, "delta")
                assert_equal(
                    "先读到一片，确保断开时流还在运行",
                    expected=Frame("delta", {"text": FIRST_SLOW}),
                    actual=first,
                )
                assert_equal(
                    "断开前模拟模型仍有一个请求",
                    expected=1,
                    actual=await count_active(client, model.url, marker),
                )
            await await_within(
                wait_inactive(client, model.url, marker),
                seconds=1.6,
                note="客户端已断开，等待对应模型请求关闭",
            )

        async with fake_disconnect(gateway) as (body, sent):
            error_sent = any(b"event: error" in message.get("body", b"") for message in sent)
            assert_equal(
                "模型读操作收到取消，断开连接上不应再发 error 事件",
                expected=(True, False),
                actual=(body.cancelled, error_sent),
            )

    bounded(check)


class ModelBody(httpx.AsyncByteStream):
    def __init__(self, chunks: AsyncGenerator[bytes, None]) -> None:
        self.chunks = chunks

    def __aiter__(self) -> AsyncIterator[bytes]:
        return self.chunks

    async def aclose(self) -> None:
        await self.chunks.aclose()


def model_transport(chunks: AsyncGenerator[bytes, None]) -> httpx.MockTransport:
    return httpx.MockTransport(lambda _: httpx.Response(200, stream=ModelBody(chunks)))


async def check_bad_gateway(client: httpx.AsyncClient, question: str, cause: str) -> None:
    async with client.stream("POST", CHAT, json={"question": question}) as response:
        assert_equal(
            f"{cause}。先处理上游握手错误，再决定发给客户端的 HTTP 状态",
            expected=502,
            actual=response.status_code,
        )
        await response.aread()
        assert_equal(
            "上游握手失败时返回约定的 JSON 错误",
            expected={"error": ERROR},
            actual=response.json(),
        )


def test_before_headers(gateway: ModuleType, model: MockLlm) -> None:
    """下游响应开始前遇到模型握手失败，返回 502"""

    async def check() -> None:
        async with live(gateway, base_url=model.base_url) as (client, _):
            await check_bad_gateway(client, "[[scenario:server-error]]", "模型返回 HTTP 500")

        def no_connection(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("模拟模型连接失败", request=request)

        async with live(gateway, transport=httpx.MockTransport(no_connection)) as (client, _):
            await check_bad_gateway(client, "无法握手", "连接模型失败")

    bounded(check)


async def check_stream_error(response: httpx.Response, *, after_delta: bool) -> None:
    stage = "已有分片" if after_delta else "尚无分片"
    assert_equal(
        f"模型握手成功后，{stage}时下游响应状态仍为 200",
        expected=200,
        actual=response.status_code,
    )
    try:
        events = [frame async for frame in frames(response) if frame.event != "comment"]
    except httpx.RemoteProtocolError:
        pytest.fail(
            explain(
                f"下游已发送 200 且{stage}。捕获模型读取错误，再结束 SSE 响应",
                expected="发一条 error 后读到 HTTP 正文结尾",
                actual="下游连接也被异常中断",
            )
        )
    assert_equal(
        f"发生错误前{stage}，应保留此前已发送的所有 delta",
        expected=after_delta,
        actual=bool(events[:-1]),
    )
    assert_equal(
        "错误前的正文只包含已生成的 delta",
        expected=True,
        actual=all(frame.event == "delta" for frame in events[:-1]),
    )
    assert_equal(
        "error 是最后一条事件，随后响应正常结束",
        expected=[Frame("error", ERROR)],
        actual=events[-1:],
    )


def test_after_headers(gateway: ModuleType, model: MockLlm) -> None:
    """下游响应开始后遇到模型读取失败，发送 error 并结束"""

    async def check() -> None:
        async with (
            live(gateway, base_url=model.base_url) as (client, _),
            client.stream("POST", CHAT, json={"question": "[[scenario:stream-cut]]"}) as response,
        ):
            await check_stream_error(response, after_delta=True)

        release = asyncio.Event()

        async def failed_read() -> AsyncGenerator[bytes, None]:
            await release.wait()
            yield b": model disconnected\n\n"
            raise httpx.ReadError("模拟模型已发送响应头，首片读取失败")

        async with (
            live(gateway, transport=model_transport(failed_read())) as (client, _),
            client.stream("POST", CHAT, json={"question": "首片前失败"}) as response,
        ):
            release.set()
            await check_stream_error(response, after_delta=False)

    bounded(check)


def model_packet(text: str) -> bytes:
    packet = {"choices": [{"delta": {"content": text}}]}
    return ("data: " + json.dumps(packet, ensure_ascii=False)).encode()


async def next_content(messages: AsyncIterator[Frame]) -> Frame | None:
    async for frame in messages:
        if frame.event != "comment":
            return frame
    return None


async def expect_ping(messages: AsyncIterator[Frame], stage: str) -> None:
    note = f"{stage}，模型暂时没有正文时应发心跳"
    frame = await await_within(anext(messages, None), seconds=1.2, note=note)
    assert_equal(note, expected=Frame("comment", "ping"), actual=frame)


def test_heartbeat(gateway: ModuleType) -> None:
    """等下一片时发送心跳且不丢失分片"""

    async def check() -> None:
        first = "第一行\n\n第二行\u2028第三行"
        second = "第二片"
        release_first = asyncio.Event()
        release_second = asyncio.Event()

        async def paused_chunks() -> AsyncGenerator[bytes, None]:
            await release_first.wait()
            packet = model_packet(first)
            split = packet.index("\u2028".encode()) + 1
            yield packet[:split]
            yield packet[split:] + b"\r"
            yield b"\n\r"
            yield b"\n"
            await release_second.wait()
            yield model_packet(second) + b"\r\r"
            yield b"data: [DONE]\n\n"

        async with (
            live(gateway, transport=model_transport(paused_chunks())) as (client, _),
            client.stream("POST", CHAT, json={"question": "两次等待"}) as response,
        ):
            messages = frames(response)
            try:
                await expect_ping(messages, "首片之前")
                release_first.set()
                first_delta = await next_content(messages)
                assert_equal(
                    "心跳后应收到第一片原文，保留正文中的换行和 Unicode 行分隔符",
                    expected=Frame("delta", {"text": first}),
                    actual=first_delta,
                )
                await expect_ping(messages, "两片之间")
                release_second.set()
                tail = [frame async for frame in messages if frame.event != "comment"]
            except httpx.RemoteProtocolError:
                pytest.fail(
                    explain(
                        "下游已发送响应头，心跳超时后应继续等待同一个模型读任务",
                        expected="空闲时发心跳，之后继续发剩下的分片",
                        actual="HTTP 正文在读完之前中断",
                    )
                )
            assert_equal(
                "两片之间的心跳后应保留第二片，流结束时发送 done",
                expected=[Frame("delta", {"text": second}), Frame("done", {})],
                actual=tail,
            )

    bounded(check)


def test_concurrent(gateway: ModuleType, model: MockLlm) -> None:
    """一个流停止时另一个流仍能独立完成"""

    async def check() -> None:
        async with live(gateway, base_url=model.base_url) as (client, _):
            async with (
                client.stream("POST", CHAT, json={"question": "慢连接 [[scenario:slow]]"}) as slow,
                client.stream("POST", CHAT, json={"question": "快连接 [[scenario:text]]"}) as fast,
            ):
                assert_equal(
                    "慢流先开始发文本",
                    expected=Frame("delta", {"text": FIRST_SLOW}),
                    actual=await first_event(slow, "delta"),
                )
                assert_equal(
                    "断开慢连接前，快连接也有正在生成的模型请求",
                    expected=1,
                    actual=await count_active(client, model.url, "快连接 [[scenario:text]]"),
                )
                await slow.aclose()
                result = [frame async for frame in frames(fast) if frame.event != "comment"]
            text = "".join(
                str(frame.data["text"])
                for frame in result
                if frame.event == "delta" and isinstance(frame.data, dict)
            )
            assert_equal(
                "快连接保留完整文本和自己的 done 事件",
                expected=(LONG_TEXT, [Frame("done", {})]),
                actual=(text, result[-1:]),
            )

    bounded(check)


def test_shutdown(gateway: ModuleType, model: MockLlm) -> None:
    """服务关闭时给正在等待模型的客户端发送 shutdown"""

    async def check() -> None:
        marker = "收到停机 [[scenario:hang]]"
        async with (
            live(gateway, base_url=model.base_url) as (client, stop),
            client.stream("POST", CHAT, json={"question": marker}) as response,
        ):

            async def remaining() -> list[Frame]:
                received: list[Frame] = []
                async for frame in frames(response):
                    if frame.event == "comment":
                        stop()
                    else:
                        received.append(frame)
                return received

            received = await await_within(
                remaining(), seconds=1.6, note="模型不吐字时，停机也必须结束在途流"
            )
            assert_equal(
                "启动停机流程后，在途连接应收到终止事件并读到 EOF",
                expected=[Frame("shutdown", {})],
                actual=received,
            )
            await await_within(
                wait_inactive(client, model.url, marker),
                seconds=1.6,
                note="收到停机事件后，等待对应模型请求关闭",
            )

    bounded(check)


class WaitingBody(httpx.AsyncByteStream):
    def __init__(self) -> None:
        self.waiting = asyncio.Event()
        self.closed = False
        self.cancelled = False

    async def __aiter__(self) -> AsyncIterator[bytes]:
        yield b'data: {"choices":[{"delta":{"content":"one"}}]}\n\n'
        self.waiting.set()
        try:
            await anyio.sleep_forever()
        except asyncio.CancelledError:
            self.cancelled = True
            raise

    async def aclose(self) -> None:
        await anyio.sleep(0)
        self.closed = True


@asynccontextmanager
async def fake_disconnect(
    gateway: ModuleType,
    *,
    while_sending: bool = False,
) -> AsyncIterator[tuple[WaitingBody, list[Message]]]:
    body = WaitingBody()
    transport = httpx.MockTransport(lambda _: httpx.Response(200, stream=body))
    app = gateway.create_app(
        "http://model.invalid/v1", stopping=asyncio.Event(), model_transport=transport
    )
    protocol: Scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": CHAT,
        "headers": [(b"content-type", b"application/json")],
        "query_string": b"",
        "root_path": "",
    }
    sent: list[Message] = []
    sending = asyncio.Event()
    requested = False

    async def receive() -> Message:
        nonlocal requested
        if not requested:
            requested = True
            return {"type": "http.request", "body": b'{"question":"cancel"}', "more_body": False}
        await (sending if while_sending else body.waiting).wait()
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        sent.append(message)
        if while_sending and b"one" in message.get("body", b""):
            sending.set()
            await anyio.sleep_forever()

    async with app.router.lifespan_context(app):
        await await_within(
            app(protocol, receive, send), seconds=1, note="模拟断开后 HTTP 处理应立即结束"
        )
        yield body, sent


def test_cleanup_waits(gateway: ModuleType) -> None:
    """客户端在发送期间断开时异步清理仍能完成"""

    async def check() -> None:
        async with fake_disconnect(gateway, while_sending=True) as (body, _):
            assert_equal(
                "发送分片时生成器停在 yield，响应退出后仍要等上游关闭",
                expected=True,
                actual=body.closed,
            )

    bounded(check)
