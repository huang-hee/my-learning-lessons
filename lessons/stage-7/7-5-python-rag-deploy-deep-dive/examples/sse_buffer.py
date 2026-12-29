"""同一条 SSE，直连和经过会攒响应的代理，客户端各在什么时候收到。"""

import asyncio
import time
from collections.abc import AsyncIterator

EVENTS = [("正在查制度", 0.0), ("住宿上限 650 元", 0.2), ("完成", 0.2)]


async def answer(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """每隔 0.2 秒写一条事件，写完就推出去。"""
    await reader.readuntil(b"\r\n\r\n")
    writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n")
    for text, pause in EVENTS:
        await asyncio.sleep(pause)
        writer.write(f"data: {text}\n\n".encode())
        await writer.drain()
    writer.close()


# region proxy
def proxy(upstream_port: int, *, buffered: bool):
    async def forward(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        source, sink = await asyncio.open_connection("127.0.0.1", upstream_port)
        sink.write(await reader.readuntil(b"\r\n\r\n"))
        held = b""
        while chunk := await source.read(4096):
            if buffered:
                held += chunk  # 攒着，等上游说完
            else:
                writer.write(chunk)
                await writer.drain()
        writer.write(held)
        writer.close()
        sink.close()

    return forward


# endregion proxy


async def events(port: int) -> AsyncIterator[str]:
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"GET / HTTP/1.1\r\nHost: localhost\r\n\r\n")
    await reader.readuntil(b"\r\n\r\n")
    while line := await reader.readline():
        if line.startswith(b"data: "):
            yield line[6:].decode().strip()
    writer.close()


async def main() -> None:
    async with await asyncio.start_server(answer, "127.0.0.1", 0) as app:
        port = app.sockets[0].getsockname()[1]
        ports = {"直连": port}
        proxies = []
        for name, buffered in [("经过代理，不攒", False), ("经过代理，攒着", True)]:
            server = await asyncio.start_server(proxy(port, buffered=buffered), "127.0.0.1", 0)
            proxies.append(server)
            ports[name] = server.sockets[0].getsockname()[1]
        for name, target in ports.items():
            started = time.monotonic()
            arrived = [f"{time.monotonic() - started:.1f}" async for _ in events(target)]
            print(f"{name}：第 {'、'.join(arrived)} 秒各到一条")
        for server in proxies:
            server.close()


asyncio.run(main())
