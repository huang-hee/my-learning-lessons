"""逐行查看本机 MCP 客户端与服务端的真实收发。"""

import asyncio
import json
import sys
from contextlib import suppress
from itertools import count
from pathlib import Path

from transport import JsonObject, ProtocolError, object_params

TIMEOUT = 4
VERSION = "2025-11-25"


# region trace
class Probe:
    def __init__(self, writer: asyncio.StreamWriter, reader: asyncio.StreamReader) -> None:
        self.writer = writer
        self.reader = reader
        self.ids = count(1)

    async def send(self, message: JsonObject) -> None:
        line = json.dumps(message, ensure_ascii=False)
        print(f"→ {line}", flush=True)
        self.writer.write((line + "\n").encode("utf-8"))
        await self.writer.drain()

    async def ask(self, method: str, params: JsonObject | None = None) -> JsonObject:
        request_id = next(self.ids)
        await self.send(
            {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}
        )
        raw = await asyncio.wait_for(self.reader.readline(), TIMEOUT)
        if not raw:
            raise RuntimeError("服务端在回复前就关闭了 stdout")
        line = raw.decode("utf-8").rstrip("\r\n")
        print(f"← {line}", flush=True)
        try:
            response = object_params(json.loads(line))
        except (ValueError, ProtocolError) as error:
            raise RuntimeError("stdout 的这一行无法解析为 JSON-RPC 对象") from error
        if response.get("jsonrpc") != "2.0" or response.get("id") != request_id:
            raise RuntimeError(f"收到的消息不是对 id={request_id} 的 JSON-RPC 响应")
        return response


# endregion trace


async def inspect(probe: Probe) -> None:
    print("第 1 幕　初始化连接")
    response = await probe.ask(
        "initialize",
        {
            "protocolVersion": VERSION,
            "capabilities": {},
            "clientInfo": {"name": "lesson-probe", "version": "1.0.0"},
        },
    )
    if "error" in response:
        print("初始化被拒绝，等实现第 1 步后再继续。")
        return
    info = object_params(response.get("result"))
    if info.get("protocolVersion") != VERSION:
        raise RuntimeError("探针不支持服务端选定的协议版本")
    await probe.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
    await probe.ask("ping")

    print("第 2 幕　发现工具并调用")
    await probe.ask("tools/list")
    await probe.ask("tools/call", {"name": "daily_allowance", "arguments": {"city": "杭州"}})

    print("第 3 幕　读取资源和渲染提示词")
    await probe.ask("resources/list")
    await probe.ask("resources/read", {"uri": "policy://travel/domestic"})
    await probe.ask("prompts/list")
    await probe.ask("prompts/get", {"name": "check_claim", "arguments": {"city": "上海"}})

    print("第 4 幕　比较调用失败与协议错误")
    await probe.ask("tools/call", {"name": "daily_allowance", "arguments": {"city": "苏州"}})
    await probe.ask("tools/call", {"name": "no_such_tool"})


# region shutdown
async def close(process: asyncio.subprocess.Process, writer: asyncio.StreamWriter) -> None:
    writer.close()
    try:
        await asyncio.wait_for(process.wait(), TIMEOUT)
    except TimeoutError:
        with suppress(ProcessLookupError):
            process.terminate()
        try:
            await asyncio.wait_for(process.wait(), TIMEOUT)
        except TimeoutError:
            with suppress(ProcessLookupError):
                process.kill()
            await process.wait()


# endregion shutdown


async def main() -> None:
    server = Path(__file__).with_name("server.py")
    process = await asyncio.create_subprocess_exec(
        sys.executable, str(server), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE
    )
    if process.stdin is None or process.stdout is None:
        raise RuntimeError("启动本地服务时没有建立 stdio 管道")
    try:
        await inspect(Probe(process.stdin, process.stdout))
    finally:
        print("第 5 幕　关闭子进程的 stdin，等待退出")
        await close(process, process.stdin)
        print(f"服务端退出码：{process.returncode}")
    if process.returncode:
        raise RuntimeError("服务端未正常退出")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except TimeoutError:
        raise SystemExit("等待响应超时。检查服务端是否发送换行并刷新 stdout。") from None
    except RuntimeError as error:
        raise SystemExit(str(error)) from None
