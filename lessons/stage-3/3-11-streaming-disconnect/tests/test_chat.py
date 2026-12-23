import asyncio
import inspect
import json
import linecache
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import aclosing, asynccontextmanager
from pathlib import Path
from time import monotonic
from types import ModuleType
from urllib.request import parse_http_list

import anyio
import httpx
from lesson_kit import MockLlm, assert_equal, await_within, explain, target_dir
from starlette.types import ASGIApp, Message, Receive, Scope, Send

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
# 正常只要几十毫秒。留足余量，机器很忙时也不误判；[[scenario:slow]] 全部生成完要十几秒，仍分得开
LIMIT = 6
# 比 LIMIT 长：用例自己写明了在等什么时，先由用例说明
HTTP_TIMEOUT = 7
FIRST_NOTE = "模型已经给出第一片，网关却一直没有发出去。拿到一片就要发一片"
# 起始代码 upstream.py 里定义的异常
MODEL_ERROR = "ModelStreamError"


def bounded[Result](run: Callable[[], Awaitable[Result]]) -> Result:
    async def check() -> Result:
        return await await_within(run(), seconds=40, note="本地流式接口需要在限定时间内完成")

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
    watched = Watched()
    app.add_middleware(Watcher, watched=watched)
    server = gateway.ChatServer(app, stopping)

    def stop() -> None:
        server.should_exit = True

    async with (
        serve(server) as url,
        httpx.AsyncClient(base_url=url, trust_env=False, timeout=HTTP_TIMEOUT) as client,
    ):
        try:
            yield client, stop
        except Exception as error:
            # 被测代码自己抛了异常时，说明里指到它的文件和行号。
            # 上游失败没被接住也会走到这里，那种情况用例自己的说明更清楚
            for crash in watched.crashes:
                if not isinstance(crash, httpx.HTTPError) and type(crash).__name__ != MODEL_ERROR:
                    raise crash from None
            if isinstance(error, httpx.TimeoutException):
                raise AssertionError(timeout_text(watched)) from None
            raise


class Watched:
    """被测应用在服务器里的情况，客户端看不到这些。"""

    def __init__(self) -> None:
        # 没有处理的异常。真实服务器只会给客户端一个 500 或者断开连接
        self.crashes: list[Exception] = []
        # 还没有发出响应头的请求
        self.silent: list[Awaitable[None]] = []


class Watcher:
    def __init__(self, app: ASGIApp, watched: Watched) -> None:
        self.app = app
        self.watched = watched

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def tracked(message: Message) -> None:
            if message["type"] == "http.response.start" and handling in self.watched.silent:
                self.watched.silent.remove(handling)
            await send(message)

        handling = self.app(scope, receive, tracked)
        if scope["type"] == "http":
            self.watched.silent.append(handling)
        try:
            await handling
        except Exception as error:
            self.watched.crashes.append(error)
            raise


def timeout_text(watched: Watched) -> str:
    if not watched.silent:
        return explain(
            f"响应头已经发出，之后 {HTTP_TIMEOUT} 秒没有收到新的正文",
            expected="有新的分片就发出去，空闲时发心跳",
            actual="一直没有数据",
        )
    where = learner_line(watched.silent[-1])
    return explain(
        f"{HTTP_TIMEOUT} 秒内没有收到响应头。流式响应要先把响应头发出去，再边读模型边往下发；"
        "先把模型读完再返回响应，客户端就一直等着" + (f"\n位置：{where}" if where else ""),
        expected="模型握手成功后，马上返回流式响应",
        actual="处理函数还没有返回响应",
    )


def learner_line(waiting: object) -> str:
    """沿着 await 一层层往里找，返回最里面一处落在学习者代码里的位置。"""
    found = ""
    target = target_dir().resolve()
    while inspect.iscoroutine(waiting):
        frame = waiting.cr_frame
        if frame is not None:
            path = Path(frame.f_code.co_filename).resolve()
            if path.is_relative_to(target):
                code = linecache.getline(str(path), frame.f_lineno).strip()
                found = f"{path.relative_to(target)} 第 {frame.f_lineno} 行：{code}"
        waiting = waiting.cr_await
    return found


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
                raise AssertionError(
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
            aclosing(frames(response)) as messages,
        ):
            first = await await_within(
                first_event(messages, "delta"),
                seconds=LIMIT,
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
            async with (
                client.stream("POST", CHAT, json={"question": marker}) as response,
                aclosing(frames(response)) as messages,
            ):
                first = await first_event(messages, "delta")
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
                seconds=LIMIT,
                note="客户端已断开，等待对应模型请求关闭",
            )

        body = WaitingBody()
        async with direct_call(gateway, body) as call:
            await await_within(body.waiting.wait(), seconds=LIMIT, note="等待网关向模型要第二片")
            call.disconnect.set()
            await await_within(call.task, seconds=LIMIT, note="模拟断开后 HTTP 处理应立即结束")
            assert_equal(
                "客户端断开时，正在等待的模型读取应收到取消",
                expected="读取已取消",
                actual="读取已取消" if body.cancelled else "读取没有取消",
            )
            assert_equal(
                "断开不是模型出错，不应再发 error 事件",
                expected=["delta"],
                actual=[event for event in await call.events() if event != "comment"],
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
        raise AssertionError(
            explain(
                f"下游已发送 200 且{stage}。捕获模型读取错误，再结束 SSE 响应",
                expected="发一条 error 后读到 HTTP 正文结尾",
                actual="下游连接也被异常中断",
            )
        ) from None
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
    frame = await await_within(anext(messages, None), seconds=LIMIT, note=note)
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
                raise AssertionError(
                    explain(
                        "下游已发送响应头，心跳超时后应继续等待同一个模型读任务",
                        expected="空闲时发心跳，之后继续发剩下的分片",
                        actual="HTTP 正文在读完之前中断",
                    )
                ) from None
            assert_equal(
                "两片之间的心跳后应保留第二片，流结束时发送 done",
                expected=[Frame("delta", {"text": second}), Frame("done", {})],
                actual=tail,
            )

    bounded(check)


class FastModel(httpx.AsyncByteStream):
    """不停地给出分片，一共 PIECES 片。taken 是已经被取走的片数。"""

    PIECES = 2048
    TEXT = "x" * 4000

    def __init__(self) -> None:
        self.taken = 0

    async def __aiter__(self) -> AsyncIterator[bytes]:
        packet = model_packet(self.TEXT) + b"\n\n"
        for _ in range(self.PIECES):
            self.taken += 1
            yield packet
            await asyncio.sleep(0)
        yield b"data: [DONE]\n\n"


# 正确的写法取走 1 片到十几片，带队列时再加上队列的长度
MAX_TAKEN = 512


async def settled(model: FastModel) -> None:
    """等上游不再被取走新的分片。

    网关和这个用例在同一个事件循环里：循环空转几千圈、又过了一小段时间都没有新增，才算停住。
    机器忙只会让这里多等一会儿，不会让正确的写法被取走更多。
    """
    before, turns, since = -1, 0, monotonic()
    while turns < 3000 or monotonic() - since < 0.3:
        await asyncio.sleep(0)
        turns += 1
        if model.taken != before:
            before, turns, since = model.taken, 0, monotonic()


def test_backpressure(gateway: ModuleType) -> None:
    """客户端不读时上游也停止读取，恢复读取后一片不少"""

    async def check() -> None:
        model = FastModel()
        # 发送停在第一片上，等于客户端不读、缓冲区又满了。不经过套接字，结果与系统缓冲区的大小无关
        async with direct_call(gateway, model, hold_at=b"xxxx") as call:
            await call.wait_held()
            await await_within(settled(model), seconds=30, note="发送停住以后，等上游也停住")
            if model.taken > MAX_TAKEN:
                raise AssertionError(
                    explain(
                        "第一片还没有发完，网关却一直在从上游读，读到的都堆在内存里",
                        expected=f"停住时最多取走 {MAX_TAKEN} 片（上游一共 {model.PIECES} 片）",
                        actual=f"取走了 {model.taken} 片",
                    )
                )
            call.resume.set()
            await await_within(call.task, seconds=30, note="恢复发送后，等响应结束")
            received = [
                frame async for frame in frames(call.response()) if frame.event != "comment"
            ]
            assert_equal(
                "恢复发送后，应收到全部文字和一条 done",
                expected=(model.PIECES * len(model.TEXT), [Frame("done", {})]),
                actual=(text_length(*received), received[-1:]),
            )

    bounded(check)


def text_length(*received: Frame | None) -> int:
    return sum(
        len(str(frame.data["text"]))
        for frame in received
        if frame and frame.event == "delta" and isinstance(frame.data, dict)
    )


def test_concurrent(gateway: ModuleType, model: MockLlm) -> None:
    """一个流停止时另一个流仍能独立完成"""

    async def check() -> None:
        async with live(gateway, base_url=model.base_url) as (client, _):
            async with (
                client.stream("POST", CHAT, json={"question": "慢连接 [[scenario:slow]]"}) as slow,
                client.stream("POST", CHAT, json={"question": "快连接 [[scenario:text]]"}) as fast,
                aclosing(frames(slow)) as slow_messages,
            ):
                assert_equal(
                    "慢流先开始发文本",
                    expected=Frame("delta", {"text": FIRST_SLOW}),
                    actual=await first_event(slow_messages, "delta"),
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
                remaining(),
                # 比 ChatServer 的 timeout_graceful_shutdown（5 秒）短，否则分不清是谁结束了流
                seconds=4,
                note="模型不吐字时，停机也必须结束在途流",
            )
            assert_equal(
                "启动停机流程后，在途连接应收到终止事件并读到 EOF",
                expected=[Frame("shutdown", {})],
                actual=received,
            )
            await await_within(
                wait_inactive(client, model.url, marker),
                seconds=LIMIT,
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


class DirectCall:
    """不经过服务器和套接字，直接用 ASGI 消息调用应用。发送停在哪、什么时候断开，由用例决定。"""

    def __init__(self, hold_at: bytes | None) -> None:
        self.hold_at = hold_at
        self.sent: list[Message] = []
        self.held = asyncio.Event()
        self.resume = asyncio.Event()
        self.disconnect = asyncio.Event()
        self.asked = False
        self.scope: Scope = {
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
        self.task: asyncio.Task[None]
        # 取消它，等于响应外面的中间件到了总时限
        self.outer = anyio.CancelScope()

    async def receive(self) -> Message:
        if not self.asked:
            self.asked = True
            return {"type": "http.request", "body": b'{"question":"direct"}', "more_body": False}
        await self.disconnect.wait()
        return {"type": "http.disconnect"}

    async def send(self, message: Message) -> None:
        self.sent.append(message)
        if self.hold_at is not None and self.hold_at in message.get("body", b""):
            self.held.set()
            await self.resume.wait()

    async def run(self, app: ASGIApp) -> None:
        with self.outer:
            await app(self.scope, self.receive, self.send)

    async def wait_held(self) -> None:
        held = asyncio.create_task(self.held.wait())
        await await_within(
            asyncio.wait({held, self.task}, return_when=asyncio.FIRST_COMPLETED),
            seconds=LIMIT,
            note=FIRST_NOTE,
        )
        held.cancel()
        if self.task.done():
            self.task.result()
        if not self.held.is_set():
            raise AssertionError(
                explain(FIRST_NOTE, expected="发出文本", actual="没有文本就结束了")
            )

    def response(self) -> httpx.Response:
        start = next(m for m in self.sent if m["type"] == "http.response.start")
        body = b"".join(m.get("body", b"") for m in self.sent)
        return httpx.Response(start["status"], headers=start["headers"], content=body)

    async def events(self) -> list[str]:
        return [frame.event async for frame in frames(self.response())]

    def ended(self) -> bool:
        return any(
            m["type"] == "http.response.body" and not m.get("more_body", False) for m in self.sent
        )


@asynccontextmanager
async def direct_call(
    gateway: ModuleType, model: httpx.AsyncByteStream, *, hold_at: bytes | None = None
) -> AsyncIterator[DirectCall]:
    transport = httpx.MockTransport(lambda _: httpx.Response(200, stream=model))
    app = gateway.create_app(
        "http://model.invalid/v1", stopping=asyncio.Event(), model_transport=transport
    )
    call = DirectCall(hold_at)
    async with app.router.lifespan_context(app):
        call.task = asyncio.create_task(call.run(app))
        try:
            yield call
        finally:
            call.resume.set()
            call.task.cancel()
            await asyncio.wait({call.task}, timeout=LIMIT)


async def expect_closed(body: WaitingBody, when: str) -> None:
    deadline = monotonic() + 1
    while not body.closed and monotonic() < deadline:
        await asyncio.sleep(0.01)
    assert_equal(
        f"{when}，响应退出时仍要把上游关掉",
        expected="上游已关闭",
        actual="上游已关闭" if body.closed else "上游没有关闭",
    )


def test_cleanup_waits(gateway: ModuleType) -> None:
    """响应中途被取消时异步清理仍能完成，正文也不当成正常结束"""

    async def check() -> None:
        for when in ("发送途中客户端断开", "发送途中外层的总时限到了"):
            body = WaitingBody()
            async with direct_call(gateway, body, hold_at=b"one") as call:
                await call.wait_held()
                if when == "发送途中客户端断开":
                    call.disconnect.set()
                else:
                    call.outer.cancel()
                await await_within(
                    asyncio.wait({call.task}), seconds=LIMIT, note=f"{when}，响应应立即结束"
                )
                await expect_closed(body, when)

        body = WaitingBody()
        when = "等模型时，外面用 task.cancel() 取消了响应"
        async with direct_call(gateway, body) as call:
            await await_within(body.waiting.wait(), seconds=LIMIT, note="等待网关向模型要第二片")
            call.task.cancel()
            await await_within(
                asyncio.wait({call.task}), seconds=LIMIT, note=f"{when}，响应应立即结束"
            )
            await expect_closed(body, when)
            events = [event for event in await call.events() if event not in ("comment", "delta")]
            if call.ended() or events:
                raise AssertionError(
                    explain(
                        f"{when}，回答只发了一半，不能让客户端以为已经发完。"
                        "接住 CancelledError 以后没有再抛出，就会这样",
                        expected="不再发事件，也不发正文的结束标记",
                        actual=f"发了 {events[0]} 事件" if events else "正文被当成正常结束",
                    )
                )

    bounded(check)
