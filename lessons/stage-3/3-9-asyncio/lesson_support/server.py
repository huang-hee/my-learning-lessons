"""判题测试和示例共用的本地 HTTP 服务器，不访问外网。

服务器在后台线程里运行自己的事件循环：被测代码就算阻塞了自己的事件循环，
服务器照样按时响应、照样如实统计「同时在处理几个请求」。

路由：
- /delay/<毫秒>：等这么久再返回 200，响应体是请求路径
- /status/<状态码>：立刻返回这个状态码
- /hang：一直不响应，直到客户端断开
- /close：读完请求就断开连接，不发任何响应，用来制造连接失败
- /drip/<毫秒>：马上返回响应头，然后每 50 毫秒发 1 个字节，持续这么久
- /until/<个数>：等服务器一共收到这么多个请求（算上它自己）再返回 200，用来确认几个请求同时在进行
- /alone：等到服务器只剩它这一个请求在进行再返回 200；前面的请求没有断开，它就一直等
- /bad-gzip：声明响应体用 gzip 压缩，发的却不是压缩数据，客户端解不开
"""

import asyncio
import threading
import time
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from http import HTTPStatus
from typing import Literal, Self

type EventKind = Literal["start", "finish", "disconnect"]


@dataclass(frozen=True, slots=True)
class ServerEvent:
    kind: EventKind
    path: str
    status: int | None
    # 这个事件发生后，服务端同时在处理的请求数
    active: int


DRIP_INTERVAL = 0.05


class LocalServer:
    def __init__(self, on_event: Callable[[ServerEvent], None] | None = None) -> None:
        self._on_event = on_event
        self._lock = threading.Lock()
        self._active = 0
        self._max_active = 0
        self._received = 0
        self._finished: list[str] = []
        self._disconnected: list[str] = []
        self._loop = asyncio.new_event_loop()
        self._ready = threading.Event()
        self._thread = threading.Thread(target=self._run, name="local-server", daemon=True)
        self._server: asyncio.Server | None = None
        self._startup_error: Exception | None = None
        self.port = 0

    # ---- 生命周期 ----

    def __enter__(self) -> Self:
        self._thread.start()
        if not self._ready.wait(timeout=5):
            raise RuntimeError("本地测试服务器没有按时启动")
        if self._startup_error is not None:
            raise RuntimeError("本地测试服务器启动失败") from self._startup_error
        return self

    def __exit__(self, *_: object) -> None:
        self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join(timeout=5)

    def _run(self) -> None:
        asyncio.set_event_loop(self._loop)
        try:
            self._server = self._loop.run_until_complete(
                asyncio.start_server(self._handle, host="127.0.0.1", port=0)
            )
        except Exception as error:
            # 交给 __enter__ 抛出，否则调用方只会等到「没有按时启动」
            self._startup_error = error
            self._loop.close()
            self._ready.set()
            return
        self.port = self._server.sockets[0].getsockname()[1]
        self._ready.set()
        try:
            self._loop.run_forever()
        finally:
            self._loop.run_until_complete(self._shutdown(self._server))
            self._loop.close()

    async def _shutdown(self, server: asyncio.Server) -> None:
        """停止监听，取消还在处理的连接，并等它们都清理完。"""
        server.close()
        handlers = asyncio.all_tasks() - {asyncio.current_task()}
        for task in handlers:
            task.cancel()
        await asyncio.gather(*handlers, return_exceptions=True)
        await server.wait_closed()

    # ---- 给测试和示例用的查询 ----

    def url(self, path: str) -> str:
        return f"http://127.0.0.1:{self.port}{path}"

    @property
    def active(self) -> int:
        with self._lock:
            return self._active

    @property
    def max_active(self) -> int:
        with self._lock:
            return self._max_active

    @property
    def received(self) -> int:
        """到目前为止一共收到多少个请求。"""
        with self._lock:
            return self._received

    @property
    def disconnected(self) -> list[str]:
        with self._lock:
            return list(self._disconnected)

    async def wait_until(self, condition: Callable[[], bool], timeout: float) -> bool:
        """在调用方的事件循环里轮询，直到条件成立或超时。"""
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if condition():
                return True
            await asyncio.sleep(0.01)
        return condition()

    # ---- 处理请求 ----

    def _record(self, kind: EventKind, path: str, status: int | None) -> None:
        with self._lock:
            if kind == "start":
                self._active += 1
                self._received += 1
                self._max_active = max(self._max_active, self._active)
            else:
                self._active -= 1
                (self._finished if kind == "finish" else self._disconnected).append(path)
            event = ServerEvent(kind, path, status, self._active)
        if self._on_event is not None:
            self._on_event(event)

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request_line = await reader.readline()
            while (await reader.readline()).strip():
                pass  # 跳过请求头
            parts = request_line.decode("latin-1").split(" ")
            if len(parts) < 2:
                return
            path = parts[1]
            self._record("start", path, None)
            status: int | None = None
            try:
                status = await self._respond(path, reader, writer)
            except (ConnectionError, asyncio.IncompleteReadError):
                status = None
            finally:
                self._record("disconnect" if status is None else "finish", path, status)
        finally:
            writer.close()
            with suppress(ConnectionError):
                await writer.wait_closed()

    async def _respond(
        self, path: str, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> int | None:
        """返回响应的状态码；客户端中途断开时返回 None。"""
        route, _, argument = path.split("?", 1)[0].lstrip("/").partition("/")

        if route == "delay":
            if await _client_left_within(int(argument) / 1000, reader):
                return None
            await _send(writer, 200, path.encode())
            return 200
        if route == "status":
            status = int(argument)
            await _send(writer, status, f"status {status}".encode())
            return status
        if route == "hang":
            await _client_left_within(None, reader)
            return None
        if route == "until":
            while self.received < int(argument):
                if await _client_left_within(0.01, reader):
                    return None
            await _send(writer, 200, path.encode())
            return 200
        if route == "alone":
            while self.active > 1:
                if await _client_left_within(0.01, reader):
                    return None
            await _send(writer, 200, path.encode())
            return 200
        if route == "bad-gzip":
            await _send(writer, 200, b"not gzip", "Content-Encoding: gzip")
            return 200
        if route == "close":
            # 不连一个没人监听的端口来制造失败：Windows 连接被拒绝时会重试约 2 秒，会被判成超时
            return None
        if route == "drip":
            count = max(1, int(argument) // int(DRIP_INTERVAL * 1000))
            writer.write(_head(200, count))
            await writer.drain()
            for _ in range(count):
                if await _client_left_within(DRIP_INTERVAL, reader):
                    return None
                writer.write(b".")
                await writer.drain()
            return 200
        await _send(writer, 404, b"not found")
        return 404


def _head(status: int, length: int, *extra: str) -> bytes:
    lines = [
        f"HTTP/1.1 {status} {HTTPStatus(status).phrase}",
        "Content-Type: text/plain",
        f"Content-Length: {length}",
        "Connection: close",
        *extra,
    ]
    return ("\r\n".join(lines) + "\r\n\r\n").encode()


async def _send(writer: asyncio.StreamWriter, status: int, body: bytes, *extra: str) -> None:
    writer.write(_head(status, len(body), *extra) + body)
    await writer.drain()


async def _client_left_within(seconds: float | None, reader: asyncio.StreamReader) -> bool:
    """等待 seconds 秒（None 表示一直等）；期间客户端断开连接就提前返回 True。"""
    eof = asyncio.create_task(reader.read(1))
    try:
        done, _ = await asyncio.wait({eof}, timeout=seconds)
        return bool(done)
    finally:
        eof.cancel()
        with suppress(asyncio.CancelledError):
            await eof
